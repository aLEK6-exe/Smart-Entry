// The devices panel's pure half (3.5 Part 3, DECISION 6 — RPT-10's list and banner): reading the
// devices rows the event dashboard reads, and the staleness math the banner follows. Pure rules,
// no I/O, testable without a server — the same division as audit-log.ts beside the audit view.
//
// WHAT THE TABLE OWNS (schema v0 wrote it all, nothing new lands in 3.5): devices.id is the
// phone's own client UUID (SCN-11, stamped by the sync door's upsert), devices.user_id the
// operator, devices.gate and devices.last_sync_at stamped at every sync, and
// devices.pending_scans the phone's OWN report as of its last sync (3.5's grown door stamps it;
// the server never guesses it — 3.4 DECISION 1's own line). The read rides the DEVICES TABLE'S
// OWN RLS (owner/manager/admin read, schema v0's policy waiting), so this file never repeats a
// gate: the page's own view_event_dashboard set is the policy's own set, and
// event-devices-sql.test.ts pins that the two cannot drift.
//
// THE BANNER'S RULE (RPT-10, verbatim): "N devices haven't synced: totals and over-admission
// checks are incomplete" while ANY device of the event has pending > 0 or a last sync older than
// 30 minutes. The 30 is a constant in the PAGE, not a setting — this module takes the minutes as
// an argument so the math is testable without importing the page, and the drift test pins the
// page's constant so the banner and RPT-10's default cannot drift apart. A device that has never
// synced cannot be fresh, but the sync door itself creates the row at first sync, so null is
// belt-and-braces, not a state the door produces.

/** One device of the event, as the dashboard shows it. The operator's e-mail is resolved by the
 *  page's loader (the browser cannot read auth.users — the list_team_members precedent), so it
 *  is NOT this type's to carry. */
export type EventDevice = {
  /** devices.id — the phone's client UUID. Shown as the short id. */
  deviceId: string;
  /** devices.user_id — joined to an e-mail by the loader, or shown not at all. */
  userId: string;
  /** devices.gate — the gate the phone last reported; null when it carried none. */
  gate: string | null;
  /** devices.last_sync_at — ISO text; null when the device has never synced. */
  lastSyncAt: string | null;
  /** devices.pending_scans — the phone's own report, as of its last sync. */
  pendingScans: number;
};

/** The banner's own condition for one device: pending > 0, or a last sync older than
 *  `minutes` (null counts as never, and never is not fresh). Exactly `minutes` old is NOT
 *  stale — the banner says OLDER than, and the boundary test pins it. */
export function isStaleDevice(device: EventDevice, nowMs: number, minutes: number): boolean {
  if (device.pendingScans > 0) return true;
  if (device.lastSyncAt === null) return true;
  const syncedAt = Date.parse(device.lastSyncAt);
  if (Number.isNaN(syncedAt)) return true;
  return nowMs - syncedAt > minutes * 60_000;
}

/** How many devices the banner counts (RPT-10's "N"): the stale ones, nothing else. */
export function staleDeviceCount(devices: readonly EventDevice[], nowMs: number, minutes: number): number {
  return devices.reduce(
    (count, device) => (isStaleDevice(device, nowMs, minutes) ? count + 1 : count),
    0,
  );
}

/** The device's short id — the first 8 characters of the phone's UUID, the same cut the
 *  scanner's conflict banner makes of a ticket id. */
export function shortDeviceId(deviceId: string): string {
  return `${deviceId.slice(0, 8)}…`;
}

// The same shape every skeptical reader in this project uses for ids.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads the devices rows, ALL-OR-NOTHING: null when the answer is not an array or ANY row
 * cannot be vouched for (a bad uuid, a clock that is not a clock, a negative pending count) —
 * the page then says it could not load, because a freshness panel with a hole in it would
 * quietly call the missing phone fresh, and a phone the banner forgot is the one it existed
 * to catch. A gate of null is honest (the phone carried none); a gate of "" is read as null
 * the same way — an empty word is no gate, not a wound.
 */
export function readDeviceRows(rows: unknown): EventDevice[] | null {
  if (!Array.isArray(rows)) return null;
  const devices: EventDevice[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return null;
    const record = row as Record<string, unknown>;

    const deviceId = record.id;
    if (typeof deviceId !== "string" || !UUID.test(deviceId)) return null;

    const userId = record.user_id;
    if (typeof userId !== "string" || !UUID.test(userId)) return null;

    const gate = record.gate;
    if (typeof gate !== "string" && gate !== null) return null;
    const gateWord = typeof gate === "string" && gate !== "" ? gate : null;

    const lastSyncAt = record.last_sync_at;
    if (typeof lastSyncAt !== "string" && lastSyncAt !== null) return null;
    if (typeof lastSyncAt === "string" && (lastSyncAt === "" || Number.isNaN(Date.parse(lastSyncAt)))) {
      return null;
    }

    const pendingScans = record.pending_scans;
    if (
      typeof pendingScans !== "number" ||
      !Number.isSafeInteger(pendingScans) ||
      pendingScans < 0
    ) {
      return null;
    }

    devices.push({
      deviceId,
      userId,
      gate: gateWord,
      lastSyncAt: lastSyncAt === null ? null : lastSyncAt,
      pendingScans,
    });
  }
  return devices;
}
