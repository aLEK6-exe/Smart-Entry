// Door staff of one event (AUTH-04, SCN-11): who may scan there, and at which gate.
//
// A member with the Door staff role only sees, in the scanner, the events they are assigned to
// (`event_assignments`, read by /api/scan/events and by the pack's own check). Owners and
// managers scan at every event of their organization and need no row. This file is the pure
// half of the card that writes those rows on the event's Settings tab: what the form sends,
// what it means, and which rows must be added, changed or removed to get there. No database
// and no request here, so the rules can be tested alone.

/** A gate name is free text ("Puerta A", "VIP"); this is its longest length, after trimming. */
export const GATE_MAX_LENGTH = 40;

/** The form's field names. One `assigned` value per chosen member; one gate field per member. */
export const ASSIGNED_FIELD = "assigned";
export const gateField = (membershipId: string): string => `gate:${membershipId}`;

/** membership id → gate name, or null when the member is assigned with no gate. */
export type Assignments = ReadonlyMap<string, string | null>;

export type DoorAssignmentsError = "gate_too_long";

export type DoorAssignmentsForm =
  | { ok: true; assignments: Map<string, string | null> }
  | { ok: false; error: DoorAssignmentsError };

/** What a form's `get` and `getAll` give: enough for the real FormData and for a test's stand-in. */
export type FormLike = {
  get(name: string): unknown;
  getAll(name: string): unknown[];
};

/** An empty or blank gate means "no gate": the staff member types their own in the scanner. */
export function cleanGate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const gate = value.trim().replace(/\s+/g, " ");
  return gate === "" ? null : gate;
}

/**
 * Reads the card's form. Only members of `doorStaffIds` (the organization's active door staff,
 * as the server just read them) can be chosen: any other id the form names is dropped, so a
 * hand-made request cannot assign a stranger, a promoter or a member of another organization.
 * (The database refuses those too; this keeps the request from failing halfway.)
 */
export function readDoorAssignmentsForm(
  form: FormLike,
  doorStaffIds: Iterable<string>,
): DoorAssignmentsForm {
  const allowed = new Set(doorStaffIds);
  const assignments = new Map<string, string | null>();
  for (const value of form.getAll(ASSIGNED_FIELD)) {
    if (typeof value !== "string" || !allowed.has(value) || assignments.has(value)) continue;
    const gate = cleanGate(form.get(gateField(value)));
    if (gate !== null && gate.length > GATE_MAX_LENGTH) {
      return { ok: false, error: "gate_too_long" };
    }
    assignments.set(value, gate);
  }
  return { ok: true, assignments };
}

export type AssignmentChanges = {
  /** Members to assign now, with their gate. */
  add: { membershipId: string; gate: string | null }[];
  /** Members already assigned whose gate changed. */
  regate: { membershipId: string; gate: string | null }[];
  /** Members to unassign. A row of someone who is no longer door staff lands here too. */
  remove: string[];
};

/** The rows to write so that the event's assignments become `wanted`. Nothing else is touched. */
export function assignmentChanges(current: Assignments, wanted: Assignments): AssignmentChanges {
  const changes: AssignmentChanges = { add: [], regate: [], remove: [] };
  for (const [membershipId, gate] of wanted) {
    if (!current.has(membershipId)) changes.add.push({ membershipId, gate });
    else if ((current.get(membershipId) ?? null) !== gate) changes.regate.push({ membershipId, gate });
  }
  for (const membershipId of current.keys()) {
    if (!wanted.has(membershipId)) changes.remove.push(membershipId);
  }
  return changes;
}

export function hasChanges(changes: AssignmentChanges): boolean {
  return changes.add.length + changes.regate.length + changes.remove.length > 0;
}
