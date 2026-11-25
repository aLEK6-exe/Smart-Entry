"use server";

import { revalidatePath } from "next/cache";
import { can, type OrgRole } from "@/lib/permissions";
import { cleanAlertNote, mapAlertError, readAlertActionResult } from "@/lib/alerts";
import { createClient } from "@/lib/supabase/server";
import type { AlertActionState } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The alert lifecycle's write side (3.6 Part 2, DECISION 5): acknowledge_alert and resolve_alert
// do the moving (the migration of Part 1, with its pgtap suite). They check that the caller is
// an owner or manager of the alert's event (resolve_alerts — the alerts UPDATE policy's own set,
// the platform admin deliberately out), take the alert's row lock, re-check the authority under
// it, refuse the wrong lifecycle states, and write the audit row. The same order every queue
// door uses: the ids first (a value that is not a UUID makes Postgres throw, so it is stopped
// here), then who is asking, then the call, then the friendly error. The calls go through the
// signed-in client, never the service role, so row-level security and the doors' own checks
// always apply.
//
// Stale presses are not errors to hide: a second click, or a click in a second tab, meets
// alert_not_open and the row says "this alert already moved" with a Refresh button
// (alert-control.tsx) — the row re-reads by hand, the review controls' own shape.
//
// NO E-MAIL on a press (DECISION 6's own cut): the alert mail is the sync route's fire, because
// the mail's job is "the door just opened one"; a press is the human who already knows.

// The two pages the presses re-read: the report itself (the row's status, the summary's counts)
// and the event dashboard (the red banner's own arithmetic). A "use server" file may only
// export async actions, so the shared helper lives inside this one.
function revalidateAlertPages(): void {
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/report", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]", "page");
}

async function alertAction(
  formData: FormData,
  call: (supabase: Awaited<ReturnType<typeof createClient>>, alertId: string, note: string) => Promise<AlertActionState>,
): Promise<AlertActionState> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const alertIdValue = formData.get("alertId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  const alertId = typeof alertIdValue === "string" ? alertIdValue.trim() : "";
  if (!UUID.test(orgId) || !UUID.test(eventId) || !UUID.test(alertId)) {
    return { status: "error", error: "generic" };
  }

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
  // resolve_alerts — the alerts UPDATE policy's own set (owner/manager; the platform admin is
  // deliberately out, the policy's word). A button that would always answer not_allowed is a
  // lie, and the page refuses to draw one — this check is the same word, one door earlier.
  if (!can({ role }, "resolve_alerts")) return { status: "error", error: "not_allowed" };

  // The note is MANDATORY and cleaned HERE, first (the table's own check: a non-open alert
  // carries one; an empty note is a silent lifecycle move and never leaves the browser). The
  // database re-cleans and re-counts anyway; its word is the referee, ours is only the early
  // answer — the rejection reason's own shape with no optional branch to copy.
  const note = cleanAlertNote(formData.get("note"));
  if (note === null) return { status: "error", error: "note_invalid" };

  // A valid role in one organization cannot authorize an unrelated alert.
  const { data: event, error: eventError } = await supabase
    .from("events")
    .select("id, organizations!inner(id)")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .is("organizations.suspended_at", null)
    .maybeSingle();
  if (eventError || !event) return { status: "error", error: "not_allowed" };

  const { data: alert, error: alertError } = await supabase
    .from("over_admission_alerts")
    .select("id")
    .eq("id", alertId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (alertError || !alert) return { status: "error", error: "not_allowed" };

  return call(supabase, alert.id, note);
}

export async function acknowledgeAlert(
  _previous: AlertActionState,
  formData: FormData,
): Promise<AlertActionState> {
  return alertAction(formData, async (supabase, alertId, note) => {
    const { data, error } = await supabase.rpc("acknowledge_alert", {
      p_alert: alertId,
      p_note: note,
    });
    if (error) return { status: "error", error: mapAlertError(error) };
    // A result that does not read back is not a result (readAlertActionResult): refuse rather
    // than act on a shape nobody can name.
    if (readAlertActionResult(data) === null) return { status: "error", error: "generic" };
    revalidateAlertPages();
    return { status: "idle", ok: "acknowledged" };
  });
}

export async function resolveAlert(
  _previous: AlertActionState,
  formData: FormData,
): Promise<AlertActionState> {
  return alertAction(formData, async (supabase, alertId, note) => {
    const { data, error } = await supabase.rpc("resolve_alert", {
      p_alert: alertId,
      p_note: note,
    });
    if (error) return { status: "error", error: mapAlertError(error) };
    if (readAlertActionResult(data) === null) return { status: "error", error: "generic" };
    revalidateAlertPages();
    return { status: "idle", ok: "resolved" };
  });
}
