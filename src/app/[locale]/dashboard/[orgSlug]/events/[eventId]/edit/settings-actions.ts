"use server";

import { revalidatePath } from "next/cache";
import {
  cleanEventSettingsForm,
  mapEventSettingsError,
  toUpdateEventSettingsArgs,
} from "@/lib/event-settings";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { EventSettingsState } from "./settings-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// update_event_settings() does the saving. It checks that the caller is an owner or a manager of
// the event's organization, refuses a locked event, takes the organization and event locks, checks
// every value again and writes the audit log (see the header of lib/event-settings.ts). The seven
// columns have no direct UPDATE grant any more, so this function is the only way to save them.
// We still check first so the form fails fast with a clear message and nothing that could not be
// saved is ever sent.
//
// The order is the one of updateEvent: the two ids (a value that is not a UUID makes Postgres
// throw, so it is stopped here), then who is asking, then the values, then the call, then the
// friendly error. The values come last because the function itself checks authority before the
// values: a reviewer who sends bad values is told "not allowed", not what is wrong with them. The
// call goes through the signed-in client, never the service role, so row-level security and the
// function's own checks always apply.
//
// All seven values are sent every time. The booleans arrive as the text "true" or "false" (the
// form sends them from hidden inputs, because an unchecked checkbox sends nothing and a missing
// value is refused, never guessed). There is no redirect: the person stays on the form and sees
// "Saved", with the cleaned values that were stored. Two tabs saving at the same time is not
// handled (the last save wins; the function has no version check).
export async function updateEventSettings(
  _previous: EventSettingsState,
  formData: FormData,
): Promise<EventSettingsState> {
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

  const cleaned = cleanEventSettingsForm({
    holdMinutes: formData.get("holdMinutes"),
    proofRequired: formData.get("proofRequired"),
    maxEntriesPerOrder: formData.get("maxEntriesPerOrder"),
    allowSeparate: formData.get("allowSeparate"),
    allowGroup: formData.get("allowGroup"),
    recipientNames: formData.get("recipientNames"),
    bankDetailsOverride: {
      bank: formData.get("bank"),
      holder: formData.get("holder"),
      account: formData.get("account"),
      notes: formData.get("notes"),
    },
  });
  if (!cleaned.ok) return { status: "error", error: cleaned.error };

  // The organization id is not sent: the function reads it from the event itself.
  const { error } = await supabase.rpc(
    "update_event_settings",
    toUpdateEventSettingsArgs(eventId, cleaned.settings),
  );
  if (error) return { status: "error", error: mapEventSettingsError(error) };

  // The edit page shows the stored values. (The organization home lists title and date only.)
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");

  return { status: "saved", settings: cleaned.settings };
}
