// The counters (3.5, SCN-10, DECISION 4): the phone's HONEST BELIEF, in ENTRIES (people, D11 —
// never QR codes), computed from the same truth the ladder uses — the pack's scans plus this
// device's own unsynced rows, the two of which can never disagree by design. The belief IS the
// ladder's: nothing is counted the scanner itself would refuse to count.
//
// NO SERVER COUNTERS: the server's totals are 3.6's report's business; the phone counts what
// it believes. The online/offline chip and the last-sync line are 3.4's own product (the
// header chip, the Setup Sync section) and move nothing here.

import type { EventPack } from "@/lib/event-pack";
import type { ScanRecord } from "@/lib/scan-decision";

/** One type's line: entries admitted of entries allowed, in the pack's own type names. */
export type CountersByType = {
  typeId: string;
  name: string;
  admitted: number;
  /** The entries this type's tickets allow, summed from the pack. */
  total: number;
};

export type Counters = {
  /** Entries admitted of entries allowed, the whole event, this phone's belief. */
  admitted: number;
  total: number;
  /** One line per ticket type, in the pack's own type order. A scan the pack cannot map to a
   *  type (an amber stranger, a gone ticket) counts in the overall line but in no type's —
   *  the honest nowhere-else it belongs. */
  byType: CountersByType[];
  /** This staff member's own count: the pack's scans carrying this phone's staff e-mail plus
   *  this device's own unsynced entries. Null e-mail (offline, signed out) claims nothing
   *  from the pack — the phone cannot know whose those were. */
  own: number;
};

/**
 * Computes the counters strip. @param ownRows this device's own log rows (the whole queue is
 * fine — a row the sync door confirmed is the PACK's to count, and this reader drops it the
 * same way the ladder does, so the strip and the ladder can never disagree); @param staffEmail
 * the account's e-mail when known.
 */
export function countersOf(pack: EventPack, ownRows: readonly ScanRecord[], staffEmail: string | null): Counters {
  // The double-count pin's own arithmetic, one ladder, one sum: a synced own row is already
  // inside the pack's scans (the door ships every admission), so it never rides both.
  // SCN-14: a reversal removes the original admission from active attendance,
  // but its identity remains in the ledger to prevent pending-row double counting.
  const reversedIds = new Set(pack.reversals?.map((row) => row.scanId) ?? []);
  const knownIds = new Set(pack.version === 2 ? pack.scans.map((row) => row.id) : []);
  const activeScans = pack.scans.filter((row) => row.id === undefined || !reversedIds.has(row.id));
  const unsynced = ownRows.filter((row) => row.eventId === pack.event.id && row.syncedAt == null && row.localUndo === undefined && !knownIds.has(row.id));
  const admitted = sumScans(activeScans) + sumRows(unsynced);

  const total = pack.tickets.reduce((sum, ticket) => sum + ticket.entries, 0);

  const typeOf = new Map(pack.tickets.map((ticket) => [ticket.id, ticket.type]));
  const byAdmitted = new Map<string, number>();
  const countInto = (ticketId: string | null, entries: number) => {
    if (ticketId === null) return;
    const typeId = typeOf.get(ticketId);
    if (typeId === undefined) return;
    byAdmitted.set(typeId, (byAdmitted.get(typeId) ?? 0) + entries);
  };
  for (const scan of activeScans) countInto(scan.ticket, scan.entries);
  for (const row of unsynced) countInto(row.ticketId, row.entries);

  const byType: CountersByType[] = pack.types.map((type) => ({
    typeId: type.id,
    name: type.name,
    admitted: byAdmitted.get(type.id) ?? 0,
    total: pack.tickets.reduce((sum, ticket) => (ticket.type === type.id ? sum + ticket.entries : sum), 0),
  }));

  const ownFromPack =
    staffEmail === null ? 0 : activeScans.reduce((sum, scan) => (scan.staff === staffEmail ? sum + scan.entries : sum), 0);
  const own = ownFromPack + sumRows(unsynced);

  return { admitted, total, byType, own };
}

function sumScans(scans: readonly { entries: number }[]): number {
  return scans.reduce((sum, scan) => sum + scan.entries, 0);
}

function sumRows(rows: readonly { entries: number }[]): number {
  return rows.reduce((sum, row) => sum + row.entries, 0);
}
