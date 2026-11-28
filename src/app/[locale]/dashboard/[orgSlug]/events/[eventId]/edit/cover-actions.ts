"use server";

import { revalidatePath } from "next/cache";
import {
  COVER_BUCKET,
  COVER_MAX_BYTES,
  COVER_MIME,
  coverFileKind,
  coverObjectName,
  isCoverPath,
  mapCoverError,
  type CoverError,
} from "@/lib/event-cover";
import { isEventEditable } from "@/lib/event-edit";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { CoverState } from "./cover-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Supabase = Awaited<ReturnType<typeof createClient>>;

const fail = (error: CoverError): CoverState => ({ status: "error", error });

// The cover is changed in two places that cannot be one transaction: the file goes into the
// bucket through the Storage API, and set_event_cover decides which uploaded file the event
// points at (it checks authority and status, checks the name, checks that the object exists and
// writes the audit entry; see the header of lib/event-cover.ts). So this file does the work in an
// order that can only leave a harmless leftover file, never a cover that points at nothing:
//
//   upload: the new file is stored first, then set_event_cover points the event at it. If the
//           call fails, the new file is deleted again. If it works, the OLD file the call returned
//           is deleted. A delete that fails is ignored and never shown: the worst case is one
//           unused file in the bucket (a cleanup job comes later, see the header of
//           20261113120000_event_covers.sql).
//   remove: set_event_cover(null) first, then the file it returned is deleted, the same way.
//
// The order of the checks is the one of updateEvent: the two ids (a value that is not a UUID
// makes Postgres throw, so it is stopped here), then who is asking, then the event (read through
// the signed-in client and filtered by the organization of the form, so an event of another
// organization is "not found"), then whether it can still be edited, and only then the file. The
// checks are repeated by set_event_cover and by the bucket's policies; they are here so that a
// request that could not work never uploads a file. Everything goes through the signed-in client,
// never the service role, so row-level security and the policies always apply.
type Checked = { ok: true; supabase: Supabase; eventId: string } | { ok: false; error: CoverError };

async function checkRequest(formData: FormData): Promise<Checked> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId)) return { ok: false, error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) return { ok: false, error: "not_allowed" };

  const { data: event, error: readError } = await supabase
    .from("events")
    .select("id, status")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "generic" };
  if (!event) return { ok: false, error: "not_found" };
  if (!isEventEditable(event.status)) return { ok: false, error: "event_locked" };

  return { ok: true, supabase, eventId };
}

// Deleting a file is housekeeping: whatever happens, the person is not told and the cover that was
// just saved stays saved. Storage's remove() reports an error instead of throwing, and says
// nothing at all when a policy hides the object, so there is nothing more to check here.
async function removeObject(supabase: Supabase, path: string): Promise<void> {
  try {
    await supabase.storage.from(COVER_BUCKET).remove([path]);
  } catch {
    // ignored on purpose, see above
  }
}

// The events list and the organization's Overview show the events and the edit page shows the
// cover, so all three are stale.
function revalidateEventPages(): void {
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
}

/**
 * Uploads a new cover (the form field `file`) and makes the event point at it. A file is accepted
 * only when it is within the size limit and its FIRST BYTES say JPEG, PNG or WebP: the name and
 * the type the browser reports are not trusted, so a PDF or an SVG renamed `.jpg` is refused. The
 * kind found in the bytes also decides the stored type and the extension. The file is read into
 * memory (at most 5 MiB) and uploaded as bytes, so the content type sent to Storage is the one
 * found here and not the one the browser guessed. Every upload gets a new name and is never
 * allowed to overwrite (`upsert: false`).
 */
export async function uploadEventCover(formData: FormData): Promise<CoverState> {
  const checked = await checkRequest(formData);
  if (!checked.ok) return fail(checked.error);
  const { supabase, eventId } = checked;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("no_file");
  if (file.size > COVER_MAX_BYTES) return fail("too_big");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = coverFileKind(bytes);
  if (!kind) return fail("wrong_type");

  const name = coverObjectName(eventId, kind, crypto.randomUUID());
  const { error: uploadError } = await supabase.storage
    .from(COVER_BUCKET)
    .upload(name, bytes, { contentType: COVER_MIME[kind], upsert: false });
  if (uploadError) return fail("upload_failed");

  const { data: previous, error: setError } = await supabase.rpc("set_event_cover", {
    p_event: eventId,
    p_path: name,
  });
  if (setError) {
    await removeObject(supabase, name);
    return fail(mapCoverError(setError));
  }
  // set_event_cover returns the path it REPLACED (null when there was none). It is deleted only
  // after checking it is a cover of this same event, whatever came back.
  if (isCoverPath(eventId, previous) && previous !== name) await removeObject(supabase, previous);

  revalidateEventPages();
  return { status: "uploaded" };
}

/**
 * Removes the cover: the event stops pointing at it, then the file is deleted. An event that has
 * no cover is not an error (set_event_cover writes nothing and returns null), so a stale tab that
 * presses Remove twice simply ends up in the same place.
 */
export async function removeEventCover(formData: FormData): Promise<CoverState> {
  const checked = await checkRequest(formData);
  if (!checked.ok) return fail(checked.error);
  const { supabase, eventId } = checked;

  const { data: previous, error: setError } = await supabase.rpc("set_event_cover", {
    p_event: eventId,
    p_path: null,
  });
  if (setError) return fail(mapCoverError(setError));
  if (isCoverPath(eventId, previous)) await removeObject(supabase, previous);

  revalidateEventPages();
  return { status: "removed" };
}
