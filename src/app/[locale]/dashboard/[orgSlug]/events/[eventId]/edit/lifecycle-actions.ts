"use server";

import { revalidatePath } from "next/cache";
import {
  mapEventLifecycleError,
  parseLifecycleMove,
  toLifecycleCall,
} from "@/lib/event-lifecycle";
import { can, type OrgRole } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { LifecycleState } from "./lifecycle-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// publish_event, close_event_sales and cancel_event do the moving (see the header of
// lib/event-lifecycle.ts and the migration 20261114130000_event_lifecycle.sql). They check that the
// caller is an owner or a manager of the event's organization, read the status again after taking
// the locks, refuse what the move table does not allow, and write the audit log. The status has no
// direct UPDATE grant any more, so these functions are the only way to change it. We still check
// first so a request that could never work fails fast with a clear message.
//
// The move comes from the form as one of three exact words (parseLifecycleMove); the app never
// sends a status, only the name of a move, and each move has its own function, so there is no way to
// ask for `ended` or for going back to a draft. The order is the one of the other actions: the two
// ids and the move (a value that is not a UUID makes Postgres throw, so it is stopped here), then
// who is asking, then the call, then the friendly error. The call goes through the signed-in client,
// never the service role, so row-level security and the function's own checks always apply.
//
// A move the event has already made (a second click, or a click in a second tab) is not an error:
// the function does nothing and returns, and this returns "done" like the first time. There is no
// redirect: the page is refreshed by revalidatePath and the section shows the new status. Cancelling
// makes the event final, so after the refresh the page shows the "can no longer be edited" notice.
//
// The action takes the FormData directly (no `previous` state): the component calls it inside
// startTransition, so Next can refresh the page after revalidatePath, as the cover actions do.
export async function moveEvent(formData: FormData): Promise<LifecycleState> {
  const orgIdValue = formData.get("orgId");
  const eventIdValue = formData.get("eventId");
  const orgId = typeof orgIdValue === "string" ? orgIdValue.trim() : "";
  const eventId = typeof eventIdValue === "string" ? eventIdValue.trim() : "";
  const move = parseLifecycleMove(formData.get("move"));
  if (!UUID.test(orgId) || !UUID.test(eventId) || move === null) {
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
  if (!can({ role }, "manage_events")) return { status: "error", error: "not_allowed" };

  // The organization id is not sent: the function reads it from the event itself.
  const { fn, args } = toLifecycleCall(move, eventId);
  const { error } = await supabase.rpc(fn, args);
  if (error) return { status: "error", error: mapEventLifecycleError(error) };

  // The events list and the organization's Overview show the events with their status; the edit
  // page shows the status and the buttons.
  revalidatePath("/[locale]/dashboard/[orgSlug]", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events", "page");
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");

  return { status: "done", move };
}
