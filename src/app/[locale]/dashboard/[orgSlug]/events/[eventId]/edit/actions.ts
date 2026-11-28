"use server";

import { revalidatePath } from "next/cache";
import { cleanEventEditForm, mapEventUpdateError } from "@/lib/event-edit";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { UpdateEventState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// update_event() does the saving. It checks that the caller is an owner or a manager of the
// event's organization, takes the row lock, refuses a locked event, checks every value again and
// writes the audit log (see the header of lib/event-edit.ts). We still check first so the form fails fast with a clear message and so nothing that could not
// be saved is ever sent.
//
// The order is: the two ids (a value that is not a UUID makes Postgres throw, so it is stopped
// here), then who is asking, then the values. The values come last because update_event itself
// checks authority before the values: a reviewer who sends bad values is told "not allowed", not
// what is wrong with them. The call goes through the signed-in client, never the service role,
// so row-level security and the function's own checks always apply.
//
// There is no redirect: the person stays on the form and sees "Saved". Two tabs saving at the
// same time is not handled (the last save wins; update_event has no version check).
export async function updateEvent(
  _previous: UpdateEventState,
  formData: FormData,
): Promise<UpdateEventState> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  const { data: membership } = await supabase
    .from("memberships")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();
  const role = (membership?.role ?? null) as OrgRole | null;
  if (!can({ role }, "manage_events")) return { status: "error", error: "not_allowed" };

  const cleaned = cleanEventEditForm({
    title: formData.get("title"),
    description: formData.get("description"),
    startsAt: formData.get("startsAt"),
    endsAt: formData.get("endsAt"),
    timezone: formData.get("timezone"),
    venueName: formData.get("venueName"),
    address: formData.get("address"),
    mapUrl: formData.get("mapUrl"),
    category: formData.get("category"),
    city: formData.get("city"),
  });
  if (!cleaned.ok) return { status: "error", error: cleaned.error };
  const { update } = cleaned;

  // Every value is sent every time (null for an optional field left empty): an update is the
  // whole form. The organization id is not sent: update_event reads it from the event itself.
  const { error } = await supabase.rpc("update_event", {
    p_event: eventId,
    p_title: update.title,
    p_description: update.description,
    p_starts_at: update.startsAt,
    p_ends_at: update.endsAt,
    p_timezone: update.timezone,
    p_venue_name: update.venueName,
    p_address: update.address,
    p_map_url: update.mapUrl,
    p_category: update.category,
    p_city: update.city,
  });
  if (error) return { status: "error", error: mapEventUpdateError(error) };

  // The events list and the organization's Overview show the events (title, date); the edit
  // page shows the stored values.
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");

  return { status: "saved" };
}
