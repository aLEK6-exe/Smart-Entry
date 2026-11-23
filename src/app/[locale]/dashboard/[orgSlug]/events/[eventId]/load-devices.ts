import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { readDeviceRows, type EventDevice } from "@/lib/event-devices";

/** One device of the event with the operator resolved: the dashboard's whole row. The e-mail
 *  is null when the operator is not an active member of the organization (removed since the
 *  sync, or a platform admin) — the panel then shows the short id alone. */
export type EventDeviceWithOperator = EventDevice & { operatorEmail: string | null };

/** The loader's whole answer: the devices with their operators, and the CLOCK the staleness
 *  will be judged against — read here, not in the page component, the same way loadOrgEvents
 *  does it (the page's render stays pure; every device is judged against one now). */
export type LoadedEventDevices = {
  devices: EventDeviceWithOperator[];
  nowMs: number;
};

type MemberRow = {
  member_user_id: string;
  member_email: string | null;
};

// The devices panel's one read (3.5 Part 3, DECISION 6): the event's devices, read through the
// signed-in organizer's client under the DEVICES TABLE'S OWN RLS — owner, manager and admin
// read (schema v0 wrote the policy waiting; NO new door, NO new migration). The rows arrive
// newest sync first, so the freshest phone leads the list and the stale ones sit where the
// banner can be checked against them. The clock rides the answer so the page never reads one
// during render.
//
// The operator's e-mail cannot come from the table (the browser cannot read auth.users), so it
// rides list_team_members — the EXISTING members door built for exactly this join, gated to the
// same owner/manager set the page itself already passed. A member list that fails or refuses
// leaves the e-mails unresolved and the DEVICES untouched: the panel loses a name, never a row
// (the orders page's own rule for its delivery logs — a block that will not vouch draws no
// line).
//
// Returns null when the devices read failed or ANY row could not be read (the all-or-nothing
// rule of readDeviceRows): the page then says it could not load — a freshness panel with a
// hole in it is the banner's own lie.
export async function loadEventDevices(
  supabase: SupabaseClient,
  eventId: string,
  orgId: string,
): Promise<LoadedEventDevices | null> {
  const { data, error } = await supabase
    .from("devices")
    .select("id, user_id, gate, last_sync_at, pending_scans")
    .eq("event_id", eventId)
    .order("last_sync_at", { ascending: false, nullsFirst: false });
  if (error || !Array.isArray(data)) return null;

  const devices = readDeviceRows(data);
  if (devices === null) return null;

  // The operator's e-mail: one call for the whole roster, through the existing door.
  const emails = new Map<string, string>();
  const { data: members, error: membersError } = await supabase.rpc("list_team_members", {
    p_org: orgId,
  });
  if (!membersError && Array.isArray(members)) {
    for (const row of members as MemberRow[]) {
      if (typeof row !== "object" || row === null) continue;
      if (typeof row.member_user_id !== "string") continue;
      if (typeof row.member_email !== "string" || row.member_email === "") continue;
      emails.set(row.member_user_id, row.member_email);
    }
  }

  return {
    devices: devices.map((device) => ({
      ...device,
      operatorEmail: emails.get(device.userId) ?? null,
    })),
    nowMs: Date.now(),
  };
}
