"use server";

import { revalidatePath } from "next/cache";
import {
  assignmentChanges,
  hasChanges,
  readDoorAssignmentsForm,
} from "@/lib/door-assignments";
import { isUuid } from "@/lib/encoding";
import { createClient } from "@/lib/supabase/server";
import { loadDoorStaffEmails, loadEventAssignments } from "./door-staff";
import type { DoorStaffState } from "./door-staff-types";

// Saves who scans at one event (the Door staff card of the Settings tab).
//
// The writes go straight to `event_assignments` with the signed-in person's own client, never
// the secret key: the table's row-level security is the gate (schema v0). It lets an owner or a
// manager of the event's organization insert a row only for an ACTIVE DOOR STAFF member of that
// same organization, change a gate, and delete a row. Anyone else writes nothing.
//
// What this action adds on top is only order and manners: it reads the door staff and the
// current rows first, so it writes the difference and nothing else, and so a request that names
// someone who is not door staff is dropped instead of failing halfway.
//
// The three steps are not one transaction. Removals go first and additions last, so a failure
// in the middle leaves fewer people assigned, never more than the form asked for. The card
// then says the save failed and keeps what the person chose, and pressing Save again writes
// whatever is still missing, because the difference is worked out from what is stored.
export async function saveDoorStaff(
  orgId: string,
  eventId: string,
  _previous: DoorStaffState,
  formData: FormData,
): Promise<DoorStaffState> {
  if (!isUuid(orgId) || !isUuid(eventId)) return { status: "error", error: "generic" };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { status: "error", error: "not_allowed" };

  // The event must belong to the organization of the address. Row-level security hides an event
  // the person cannot read, so a foreign or made-up id ends here.
  const { data: event } = await supabase
    .from("events")
    .select("id")
    .eq("id", eventId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!event) return { status: "error", error: "not_allowed" };

  // list_team_members answers owners and managers only: a reviewer, a promoter or door staff
  // gets null here and stops.
  const staff = await loadDoorStaffEmails(supabase, orgId);
  if (staff === null) return { status: "error", error: "not_allowed" };

  const form = readDoorAssignmentsForm(formData, staff.keys());
  if (!form.ok) return { status: "error", error: form.error };

  const current = await loadEventAssignments(supabase, eventId);
  if (current === null) return { status: "error", error: "generic" };

  const changes = assignmentChanges(current, form.assignments);
  if (!hasChanges(changes)) return { status: "saved" };

  let failed = false;

  if (changes.remove.length > 0) {
    const { error } = await supabase
      .from("event_assignments")
      .delete()
      .eq("event_id", eventId)
      .in("membership_id", changes.remove);
    failed ||= error !== null;
  }

  for (const { membershipId, gate } of failed ? [] : changes.regate) {
    const { error } = await supabase
      .from("event_assignments")
      .update({ gate })
      .eq("event_id", eventId)
      .eq("membership_id", membershipId);
    failed ||= error !== null;
  }

  if (!failed && changes.add.length > 0) {
    const { error } = await supabase.from("event_assignments").insert(
      changes.add.map(({ membershipId, gate }) => ({
        event_id: eventId,
        membership_id: membershipId,
        gate,
      })),
    );
    failed ||= error !== null;
  }

  // Revalidated either way: part of the change may have been written.
  revalidatePath("/[locale]/dashboard/[orgSlug]/events/[eventId]/edit", "page");
  return failed ? { status: "error", error: "generic" } : { status: "saved" };
}
