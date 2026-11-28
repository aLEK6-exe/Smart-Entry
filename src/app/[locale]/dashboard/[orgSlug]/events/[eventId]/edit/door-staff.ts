import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

// What the Door staff card of the Settings tab shows: the organization's active door staff,
// each with whether they are assigned to this event and at which gate.
//
// Two reads, both under the caller's own row-level security:
//   * list_team_members is the only way to get emails (the browser cannot read auth.users), and
//     it answers owners and managers only: the same people who may open this page.
//   * event_assignments is readable by the event's owners and managers.
// Nothing is written here.

export type DoorStaffMember = {
  /** memberships.id: what event_assignments points at. */
  membershipId: string;
  email: string | null;
  assigned: boolean;
  /** The gate stored for this event; null when unassigned, or assigned with no gate. */
  gate: string | null;
};

type MemberRow = { member_id: string; member_email: string | null; member_role: string };
type AssignmentRow = { membership_id: string; gate: string | null };

/** The ids of the organization's active door staff, or null when the list could not be read. */
export async function loadDoorStaffEmails(
  supabase: SupabaseClient,
  orgId: string,
): Promise<Map<string, string | null> | null> {
  const { data, error } = await supabase.rpc("list_team_members", { p_org: orgId });
  if (error || !Array.isArray(data)) return null;
  return new Map(
    (data as MemberRow[])
      .filter((row) => row.member_role === "door_staff")
      .map((row) => [row.member_id, row.member_email ?? null]),
  );
}

/** The event's assignment rows as membership id → gate, or null when they could not be read. */
export async function loadEventAssignments(
  supabase: SupabaseClient,
  eventId: string,
): Promise<Map<string, string | null> | null> {
  const { data, error } = await supabase
    .from("event_assignments")
    .select("membership_id, gate")
    .eq("event_id", eventId);
  if (error || !Array.isArray(data)) return null;
  return new Map((data as AssignmentRow[]).map((row) => [row.membership_id, row.gate ?? null]));
}

/**
 * The card's rows, in the team list's own order (who joined first). Null when either read
 * failed, so the card can say so: an empty list would read as "you have no door staff".
 */
export async function loadDoorStaff(
  supabase: SupabaseClient,
  orgId: string,
  eventId: string,
): Promise<DoorStaffMember[] | null> {
  const [staff, assignments] = await Promise.all([
    loadDoorStaffEmails(supabase, orgId),
    loadEventAssignments(supabase, eventId),
  ]);
  if (staff === null || assignments === null) return null;
  return [...staff].map(([membershipId, email]) => ({
    membershipId,
    email,
    assigned: assignments.has(membershipId),
    gate: assignments.get(membershipId) ?? null,
  }));
}
