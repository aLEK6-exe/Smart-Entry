import { createClient } from "@/lib/supabase/server";

// GET /api/scan/events — the events the signed-in person may PREPARE a scanner for
// (3.2 Part 2, the step's DECISION 4: the event list rides RLS, no new SQL function).
//
// Why the scan set is built from the caller's OWN memberships and assignments instead of just
// reading the events table: the events READ policy is wider than the scanner's world — a
// payment_reviewer reads every event of their org and an RRPP reads non-draft ones. The pack
// door (get_event_pack) would still refuse both, but listing events the Prepare tap can only
// fail on is a broken screen. So: owner/manager → every event of their orgs (the policy's own
// answer for them); door staff → exactly their assigned events, with the gate. One gate
// (RLS), zero new SQL.
//
// The list is STATUS-BLIND, like the pack door itself: a pack is preparation, whatever the
// event's lifecycle says today. Sorted by date, soonest first — the door prepares for the
// upcoming event. 401 signed out; the scanner is a plain fetch app and no supabase-js enters
// its bundle (DECISION 5).

export type ScanEvent = {
  id: string;
  title: string;
  /** ISO text; the shell formats it. */
  startsAt: string;
  timezone: string;
  orgName: string | null;
  /** The caller's assigned gate (door staff); null for owner/manager, who type their own. */
  gate: string | null;
  /** SCN-14: the caller has an active owner or manager membership for this event. */
  canUndo?: boolean;
};

export type ScanEventsResponse = {
  account: { email: string };
  events: ScanEvent[];
};

const SCAN_ROLES = ["owner", "manager", "door_staff"] as const;

const EVENT_SELECT = "id, title, starts_at, timezone, organizations(name)";

type EventRow = {
  id: string;
  title: string;
  starts_at: string;
  timezone: string;
  organizations: { name: string } | null;
};

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user === null) {
    return Response.json({ error: "not_authenticated" }, { status: 401 });
  }

  const { data: memberships, error: membershipsError } = await supabase
    .from("memberships")
    .select("id, org_id, role")
    .eq("user_id", user.id)
    .eq("active", true)
    .in("role", [...SCAN_ROLES]);
  if (membershipsError) {
    return Response.json({ error: "read_failed" }, { status: 500 });
  }

  const managerOrgIds = [
    ...new Set(
      (memberships ?? []).filter((row) => row.role !== "door_staff").map((row) => row.org_id as string),
    ),
  ];
  const staffMembershipIds = (memberships ?? [])
    .filter((row) => row.role === "door_staff")
    .map((row) => row.id as string);

  // The caller's own assignments (the read policy lets a member read their own): the door
  // staff half of the list, and the gate the shell prefills.
  let gateByEvent = new Map<string, string | null>();
  if (staffMembershipIds.length > 0) {
    const { data: assignments, error: assignmentsError } = await supabase
      .from("event_assignments")
      .select("event_id, gate")
      .in("membership_id", staffMembershipIds);
    if (assignmentsError) {
      return Response.json({ error: "read_failed" }, { status: 500 });
    }
    gateByEvent = new Map(
      (assignments ?? []).map((row) => [row.event_id as string, row.gate as string | null]),
    );
  }

  const rows = new Map<string, EventRow>();
  const supervisorEventIds = new Set<string>();
  if (managerOrgIds.length > 0) {
    const { data, error } = await supabase.from("events").select(EVENT_SELECT).in("org_id", managerOrgIds);
    if (error) return Response.json({ error: "read_failed" }, { status: 500 });
    for (const row of (data ?? []) as unknown as EventRow[]) {
      rows.set(row.id, row);
      supervisorEventIds.add(row.id);
    }
  }
  const assignedIds = [...gateByEvent.keys()];
  if (assignedIds.length > 0) {
    const { data, error } = await supabase.from("events").select(EVENT_SELECT).in("id", assignedIds);
    if (error) return Response.json({ error: "read_failed" }, { status: 500 });
    for (const row of (data ?? []) as unknown as EventRow[]) rows.set(row.id, row);
  }

  const events: ScanEvent[] = [...rows.values()]
    .map((row) => ({
      id: row.id,
      title: row.title,
      startsAt: row.starts_at,
      timezone: row.timezone,
      orgName: row.organizations?.name ?? null,
      gate: gateByEvent.get(row.id) ?? null,
      canUndo: supervisorEventIds.has(row.id),
    }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  const body: ScanEventsResponse = { account: { email: user.email ?? "" }, events };
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
