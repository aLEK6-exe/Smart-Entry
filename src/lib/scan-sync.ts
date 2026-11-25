// The sync engine (3.4 Part 2, DECISION 7): the phone's half of §6.4. Pure code plus ONE
// orchestrated cycle whose I/O (fetch, IndexedDB) arrives injected as ports, so the tests
// drive the real rules — the grouping, the failure discipline, the merge — without a browser.
//
// THE CYCLE, per event, always in this order:
//   1. UPLOAD every unsynced row of the event (one door call per batch of SYNC_BATCH_MAX;
//      an empty batch is valid — the ~15 s stamp). Idempotency is the door's own
//      (scan_events.id = the phone's scan id, `on conflict do nothing`), so a retry is free.
//   2. DELTA: get_scan_delta since the stored pack's createdAt (the cursor the merge
//      advances; a phone with no pack skips this half — there is nothing to merge into).
//   3. MERGE the delta into the pack (DECISION 6: new tickets appended, voided flags set,
//      scans appended deduped by id) and save the merged text FIRST.
//   4. THEN mark the rows synced — the order is the safety: if the save failed, rows stay
//      pending and the stale pack still counts them (under-admitting is the safe direction);
//      marking first would leave a stale pack that forgets the phone's own admissions.
//
// A failure anywhere leaves THAT EVENT's queue untouched and its pack unrewritten — the next
// tick retries the whole cycle and the door's idempotency makes it free. Other events proceed.
// No second source of truth beside the pack: the cursor is the pack's createdAt, the
// conflict surface is the door's own over_limit answer, and the device id is the door's own.

import { readEventPack, readScan, readTicket, readReversal, validReversalLedger, writeEventPack, type EventPack, type EventPackScan, type EventPackTicket, type EventPackReversal } from "@/lib/event-pack";
import type { ScanRecord } from "@/lib/scan-decision";

/** The auto-sync interval (§6.4: "poll every ~15 s", DECISION 7). */
export const SYNC_INTERVAL_MS = 15000;

/** The door's own batch cap (sync_scans refuses more than 500 rows; the engine pages). */
export const SYNC_BATCH_MAX = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// The doors' wire answers, read skeptically (the readEventPack rule: all-or-nothing).

/** One row of sync_scans' answer: the door's confirmation of the phone's own row. */
export type SyncRowAnswer = {
  id: string;
  /** False on a replay: the server already held it (idempotency, not loss). */
  stored: boolean;
  /** The row's flag after the door recomputed the ticket's ledger (SCN-06's amber conflict). */
  overLimit: boolean;
};

export type SyncDoorAnswer = {
  /** The door's clock, ISO — the phone's last-sync time. */
  next: string;
  scans: SyncRowAnswer[];
};

/** A delta scan: the pack's own scan row WITH its id (the merge dedupes by exactly this). */
export type DeltaScan = EventPackScan & { id: string };

export type DeltaDoorAnswer = {
  next: string;
  tickets: EventPackTicket[];
  voided: string[];
  scans: DeltaScan[];
  /** Absent on legacy responses; version 2 requires a reversal ledger. */
  packVersion?: 1 | 2;
  /** Server-confirmed admission reversals (SCN-14). */
  reversals?: EventPackReversal[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readInstant(value: unknown): string | null {
  if (typeof value !== "string" || value === "" || Number.isNaN(Date.parse(value))) return null;
  return value;
}

function readBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function readUuidWord(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

/** sync_scans' jsonb answer, all-or-nothing: a bad body reads as a failed sync (the cycle
 *  throws and the queue stays untouched), never half an answer. */
export function readSyncAnswer(text: string): SyncDoorAnswer | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(body)) return null;
  const next = readInstant(body.next);
  if (next === null || !Array.isArray(body.scans)) return null;
  const scans: SyncRowAnswer[] = [];
  for (const row of body.scans) {
    if (!isObject(row)) return null;
    const id = readUuidWord(row.id);
    const stored = readBoolean(row.stored);
    const overLimit = readBoolean(row.over_limit);
    if (id === null || stored === null || overLimit === null) return null;
    scans.push({ id, stored, overLimit });
  }
  return { next, scans };
}

/** One alert the door reports as NEWLY OPENED by this call (3.6 decision 6): the ROUTE's input
 *  for the organizer mail. The phone's own reader never looks at this key — the skeptical
 *  readers' own convention, an extra key is a version, not a wound. */
export type SyncAlertFact = {
  /** The over-admitted ticket's id, whole. */
  ticket: string;
  /** The ticket's allowance. */
  entries: number;
  /** The admitted total that crossed it. */
  entriesAdmitted: number;
};

/** The door answer's `alerts` half — NOT part of readSyncAnswer, because the phone ignores the
 *  key and the ROUTE is the only reader. Absent key: null (the pre-3.6 door answered nothing,
 *  there is nothing to mail). Present but wounded: null too, all-or-nothing — a wounded half
 *  mails nothing, and that is the safe direction, because the alert row itself is durable and
 *  the report page carries it; the mail is the courtesy, never the record. */
export function readSyncAlerts(value: unknown): SyncAlertFact[] | null {
  if (!isObject(value) || value.alerts === undefined) return null;
  if (!Array.isArray(value.alerts)) return null;
  const facts: SyncAlertFact[] = [];
  for (const row of value.alerts) {
    if (!isObject(row)) return null;
    const ticket = readUuidWord(row.ticket);
    const entries = row.entries;
    const entriesAdmitted = row.entries_admitted;
    if (
      ticket === null ||
      typeof entries !== "number" ||
      !Number.isSafeInteger(entries) ||
      entries < 1 ||
      typeof entriesAdmitted !== "number" ||
      !Number.isSafeInteger(entriesAdmitted) ||
      entriesAdmitted < 1
    ) {
      return null;
    }
    facts.push({ ticket, entries, entriesAdmitted });
  }
  return facts;
}

/** get_scan_delta's jsonb answer, all-or-nothing. The tickets are the pack's own rows (one
 *  reader, one scepticism — readTicket); the scans MUST carry their own ids, because the
 *  merge's dedupe key is the id itself. */
export function readDeltaAnswer(text: string): DeltaDoorAnswer | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(body)) return null;
  const next = readInstant(body.next);
  if (next === null) return null;
  if (!Array.isArray(body.tickets) || !Array.isArray(body.voided) || !Array.isArray(body.scans)) return null;
  const tickets: EventPackTicket[] = [];
  for (const row of body.tickets) {
    const ticket = readTicket(row);
    if (ticket === null) return null;
    tickets.push(ticket);
  }
  const voided: string[] = [];
  for (const row of body.voided) {
    const id = readUuidWord(row);
    if (id === null) return null;
    voided.push(id);
  }
  const scans: DeltaScan[] = [];
  for (const row of body.scans) {
    const scan = readScan(row);
    if (scan === null || scan.id === undefined) return null;
    scans.push({ ...scan, id: scan.id });
  }
  const version = body.pack_version;
  if (version === undefined || version === 1) {
    if (body.reversals !== undefined) return null;
    return version === 1
      ? { next, tickets, voided, scans, packVersion: 1 }
      : { next, tickets, voided, scans };
  }
  if (version !== 2 || !Array.isArray(body.reversals)) return null;

  const scanIds = new Set<string>();
  for (const scan of scans) {
    if (scan.id !== scan.id.toLowerCase() || scanIds.has(scan.id)) return null;
    scanIds.add(scan.id);
  }

  const reversals: EventPackReversal[] = [];
  const reversalIds = new Set<string>();
  const reversedAdmissions = new Set<string>();
  for (const row of body.reversals) {
    const reversal = readReversal(row);
    if (reversal === null) return null;
    if (scanIds.has(reversal.id) || reversalIds.has(reversal.id) || reversedAdmissions.has(reversal.scanId)) return null;
    reversalIds.add(reversal.id);
    reversedAdmissions.add(reversal.scanId);
    reversals.push(reversal);
  }

  return { next, tickets, voided, scans, packVersion: 2, reversals };
}

// ---------------------------------------------------------------------------
// The routes' halves (pure, so the tests pin the mapping without mounting a server).

/** POST /api/scan/sync's body: { event, device, gate, scans, pending? }. The top-level shape
 *  is checked here (bad uuid → 400); the rows are the DOOR's to judge — its 22023 words reach
 *  the app as a 500, which is honest: our own engine is the only caller, and a bad row is a
 *  bug. `pending` is 3.5's phone report (RPT-10): this event's queue length at upload time,
 *  optional and non-negative — anything else is a wounded body and a 400. */
export type SyncRequest = {
  event: string;
  device: string;
  gate: string;
  scans: unknown[];
  /** This event's unsynced rows at upload time; null when the caller reported nothing (a
   *  pre-3.5 phone never wrote the field, and the door leaves the column alone). */
  pending: number | null;
};

export function readSyncRequest(body: unknown): SyncRequest | null {
  if (!isObject(body)) return null;
  const event = readUuidWord(body.event);
  const device = readUuidWord(body.device);
  if (event === null || device === null) return null;
  if (typeof body.gate !== "string" || !Array.isArray(body.scans)) return null;
  for (const row of body.scans) {
    if (!isObject(row)) return null;
  }
  // 3.5: the pending report rides only when it is a non-negative integer (a count, never a
  // float, a string or a negative). Absent and null both mean "the phone did not speak".
  let pending: number | null = null;
  if (body.pending !== undefined && body.pending !== null) {
    if (typeof body.pending !== "number" || !Number.isSafeInteger(body.pending) || body.pending < 0) {
      return null;
    }
    pending = body.pending;
  }
  return { event, device, gate: body.gate, scans: body.scans, pending };
}

/** GET /api/scan/delta's cursor: absent → null (a phone with no cursor reads a full delta),
 *  present → must be a clock reading (bad since → 400), normalized to UTC ISO for the door. */
export type SinceParam = { ok: true; since: string | null } | { ok: false };

export function parseSince(raw: string | null): SinceParam {
  if (raw === null || raw === "") return { ok: true, since: null };
  const time = new Date(raw);
  if (Number.isNaN(time.getTime())) return { ok: false };
  return { ok: true, since: time.toISOString() };
}

/** The door's words become status codes, exactly the pack route's map: not authenticated
 *  [28000] → 401, not allowed [42501] → 403, anything else (22023 included) → 500. */
export function scanDoorStatus(code: string): 401 | 403 | 500 {
  if (code === "28000") return 401;
  if (code === "42501") return 403;
  return 500;
}

// ---------------------------------------------------------------------------
// The engine's pure halves.

/** One event's slice of the pending queue. */
export type ScanUploadGroup = { event: string; rows: ScanRecord[] };

/** Groups the pending rows by their event, one door call per event (DECISION 7). Rows whose
 *  eventId is null (the red reads: invalid, forged, wrong_event — 3.3 dropped the QR's event
 *  from the record) ride the CURRENT event's group, because that is the event the phone was
 *  working when it wrote them and the door keeps the row under the event it was scanned at.
 *  Without a current event they WAIT — pending, honestly counted, never discarded. The
 *  current event always leads the list (even empty: the door's free stamp, §6.4's "poll
 *  every ~15 s so devices converge"). */
export function groupUnsyncedByEvent(rows: readonly ScanRecord[], currentEvent: string | null): ScanUploadGroup[] {
  const groups: ScanUploadGroup[] = [];
  const byEvent = new Map<string, ScanUploadGroup>();
  const groupFor = (event: string): ScanUploadGroup => {
    let group = byEvent.get(event);
    if (group === undefined) {
      group = { event, rows: [] };
      byEvent.set(event, group);
      groups.push(group);
    }
    return group;
  };
  if (currentEvent !== null) groupFor(currentEvent);
  for (const row of rows) {
    if (row.eventId !== null) {
      groupFor(row.eventId).rows.push(row);
    } else if (currentEvent !== null) {
      groupFor(currentEvent).rows.push(row);
    }
  }
  return groups;
}

/** One log row as the door's batch row: exactly the record's shape, NULL fields omitted (the
 *  door's optional keys, when present, must be the right jsonb type — a null ticketId would
 *  be refused as scan_row_invalid, so the row simply does not carry it). */
export function toSyncRow(row: ScanRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: row.id,
    scannedAt: row.scannedAt,
    outcome: row.outcome,
    entries: row.entries,
    notInPack: row.notInPack,
  };
  if (row.ticketId !== null) out.ticketId = row.ticketId;
  if (row.eventId !== null) out.eventId = row.eventId;
  if (row.gate !== null) out.gate = row.gate;
  if (row.staff !== null) out.staff = row.staff;
  if (row.localUndo !== undefined) {
    if (row.localUndo.staff !== row.staff) throw new Error("Invalid offline reversal actor");
    out.localUndo = { id: row.localUndo.id, at: row.localUndo.at };
  }
  return out;
}

/** DECISION 6: the delta merged into the pack — new tickets appended, voided flags set,
 *  scans appended deduped by scan id, createdAt advanced to the delta's next. Version stays
 *  1 (the format did not change; the writer keeps the wire shape). Pure: a failed cycle never
 *  sees this applied, and savePack takes the whole merged text or none of it. */
export function mergePackDelta(pack: EventPack, delta: DeltaDoorAnswer): EventPack {
  const knownTickets = new Set(pack.tickets.map((ticket) => ticket.id));
  const voidedIds = new Set(delta.voided);
  const markVoided = (ticket: EventPackTicket): EventPackTicket =>
    voidedIds.has(ticket.id) ? { ...ticket, voided: true } : ticket;
  const tickets = [
    ...pack.tickets.map(markVoided),
    ...delta.tickets.filter((ticket) => !knownTickets.has(ticket.id)).map(markVoided),
  ];
  const knownScanIds = new Set(
    pack.scans.map((scan) => scan.id).filter((id): id is string => id !== undefined),
  );
  const scans = [...pack.scans, ...delta.scans.filter((scan) => !knownScanIds.has(scan.id))];
  const deltaVersion = delta.packVersion ?? 1;
  if (pack.version !== deltaVersion) {
    throw new Error("event pack refresh required");
  }
  if (pack.version === 1) {
    return { ...pack, createdAt: delta.next, tickets, scans };
  }

  // SCN-14: never downgrade a reversal-aware ledger or advance its cursor
  // on an incomplete answer. Repeated delivery of an identical reversal is safe.
  if (pack.version !== 2 || pack.reversals === undefined || delta.reversals === undefined) {
    throw new Error("incomplete reversal ledger");
  }
  if (Date.parse(delta.next) < Date.parse(pack.createdAt)) {
    throw new Error("stale delta cursor");
  }

  // Admission facts are immutable. Staff email is joined at read time and
  // may legitimately change or become null after personal-data removal.
  const existingScans = new Map(pack.scans.map((scan) => [scan.id, scan]));
  const incomingScans = new Map(delta.scans.map((scan) => [scan.id, scan]));
  for (const scan of delta.scans) {
    const existing = existingScans.get(scan.id);
    if (existing === undefined) continue;
    if (
      existing.ticket !== scan.ticket ||
      existing.entries !== scan.entries ||
      existing.at !== scan.at ||
      existing.gate !== scan.gate
    ) {
      throw new Error("conflicting admission record");
    }
  }

  // Refresh display metadata only after validating every immutable fact.
  for (let index = 0; index < scans.length; index += 1) {
    const scan = scans[index];
    if (scan === undefined || scan.id === undefined) continue;
    const incoming = incomingScans.get(scan.id);
    if (incoming !== undefined && incoming.staff !== scan.staff) {
      scans[index] = { ...scan, staff: incoming.staff };
    }
  }

  const byId = new Map(pack.reversals.map((reversal) => [reversal.id, reversal]));
  for (const reversal of delta.reversals) {
    const existing = byId.get(reversal.id);
    if (existing !== undefined) {
      if (existing.scanId !== reversal.scanId || existing.at !== reversal.at) {
        throw new Error("conflicting reversal record");
      }
      continue;
    }
    byId.set(reversal.id, reversal);
  }
  const reversals = [...byId.values()];
  if (!validReversalLedger(scans, reversals)) {
    throw new Error("invalid merged reversal ledger");
  }

  return { ...pack, createdAt: delta.next, tickets, scans, reversals };
}

/** A conflict the door reported, named for the banner: the holder when the pack knows the
 *  ticket, the short id when it does not (DECISION 8 names the ticket either way). */
export type ConflictTicket = { ticketId: string; holder: string | null };

export function resolveConflicts(ids: readonly string[], pack: EventPack | null): ConflictTicket[] {
  return ids.map((ticketId) => ({
    ticketId,
    holder: pack?.tickets.find((ticket) => ticket.id === ticketId)?.holder ?? null,
  }));
}

/** Conflicts accumulate for the visit: a later sync without over-limit rows does not clear
 *  earlier ones — the door's alert stays open until a human resolves it (3.6's doors), and
 *  the banner should not blink away on a quiet tick. */
export function mergeConflicts(known: readonly ConflictTicket[], fresh: readonly ConflictTicket[]): ConflictTicket[] {
  const byId = new Map(known.map((conflict) => [conflict.ticketId, conflict]));
  for (const conflict of fresh) {
    if (!byId.has(conflict.ticketId)) byId.set(conflict.ticketId, conflict);
  }
  return [...byId.values()];
}

function batchesOf(rows: readonly ScanRecord[]): ScanRecord[][] {
  if (rows.length === 0) return [[]]; // the free stamp: an empty batch is a valid door call
  const batches: ScanRecord[][] = [];
  for (let start = 0; start < rows.length; start += SYNC_BATCH_MAX) {
    batches.push(rows.slice(start, start + SYNC_BATCH_MAX));
  }
  return batches;
}

// ---------------------------------------------------------------------------
// The cycle.

/** The cycle's I/O, injected: fetch and IndexedDB in the shell, fakes in the tests. */
export type SyncCyclePorts = {
  device: string;
  currentEvent: string | null;
  /** The phone's gate for one event (the current event's live gate; a remembered one otherwise). */
  gateOf: (event: string) => string;
  unsynced: () => Promise<ScanRecord[]>;
  /** SCN-14: atomically mark upload attempts and return the latest durable records before transmission. */
  prepareUpload?: (ids: readonly string[]) => Promise<ScanRecord[]>;
  /** Resolves with the door's raw answer text; rejects on any HTTP or network failure.
   *  `pending` is 3.5's report: this event's queue length at upload time (RPT-10 — the
   *  server never guesses it, the phone states it). */
  upload: (event: string, gate: string, rows: Record<string, unknown>[], pending: number) => Promise<string>;
  /** Resolves with the door's raw answer text; rejects on any HTTP or network failure. */
  delta: (event: string, since: string | null) => Promise<string>;
  /** The stored pack's raw text, or null when the phone has no pack for the event. */
  packText: (event: string) => Promise<string | null>;
  /** SCN-14: fetch a complete authenticated event pack for a format upgrade. */
  refreshPack?: (event: string) => Promise<string>;
  savePack: (event: string, text: string) => Promise<void>;
  markSynced: (ids: string[], at: number) => Promise<void>;
};

export type SyncCycleReport = {
  /** Events whose whole cycle succeeded (upload, and the delta merge when a pack exists). */
  events: string[];
  /** Rows the door confirmed this cycle (stored or already held — both are the server's yes). */
  uploaded: number;
  /** Events whose stored pack advanced to the delta's next. */
  merged: string[];
  /** This phone's own over-limit tickets (DECISION 8's banner). */
  conflicts: string[];
  /** Events whose cycle failed and will retry next tick. */
  failed: number;
  /** The door's clock of the last successful step, ISO — null when nothing succeeded. */
  lastSync: string | null;
  /** Rows still waiting after the cycle (SCN-20's badge). */
  pending: number;
};

export async function runSyncCycle(ports: SyncCyclePorts): Promise<SyncCycleReport> {
  const rows = await ports.unsynced();
  const groups = groupUnsyncedByEvent(rows, ports.currentEvent);
  const conflictIds = new Set<string>();
  const report: SyncCycleReport = {
    events: [],
    uploaded: 0,
    merged: [],
    conflicts: [],
    failed: 0,
    lastSync: null,
    pending: rows.length,
  };

  for (const group of groups) {
    try {
      let lastAnswer: SyncDoorAnswer | null = null;
      const localReversals = new Map<string, string>();
      let reversalsConfirmed = false;
      for (const batch of batchesOf(group.rows)) {
        // The pending report is this EVENT's queue length at upload time, stated on every
        // call: the rows are marked only after every batch lands, so the count stays true
        // through a multi-batch upload, and a failed batch leaves it honestly unconfirmed.
        const prepared = ports.prepareUpload === undefined ? batch : await ports.prepareUpload(batch.map((row) => row.id));
        const batchEvents = new Map(batch.map((row) => [row.id, row.eventId]));
        // Rejected reads without an event ID ride the current event's batch.
        if (prepared.length !== batch.length || new Set(prepared.map((row) => row.id)).size !== batchEvents.size || prepared.some((row) => !batchEvents.has(row.id) || row.eventId !== batchEvents.get(row.id))) {
          throw new Error("Prepared upload does not match the requested batch");
        }
        for (const row of prepared) {
          if (row.localUndo !== undefined) localReversals.set(row.id, row.localUndo.id);
        }
        const text = await ports.upload(group.event, ports.gateOf(group.event), prepared.map(toSyncRow), group.rows.length);
        const answer = readSyncAnswer(text);
        if (answer === null) throw new Error("unreadable sync answer");
        const expectedIds = new Set(batch.map((row) => row.id));
        const acknowledgedIds = new Set<string>();
        for (const status of answer.scans) {
          if (!expectedIds.has(status.id) || acknowledgedIds.has(status.id)) {
            throw new Error("unexpected scan acknowledgement");
          }
          acknowledgedIds.add(status.id);
        }
        if (acknowledgedIds.size !== expectedIds.size) {
          throw new Error("incomplete scan acknowledgement");
        }
        lastAnswer = answer;
        report.uploaded += batch.length;
        // The door's per-row over_limit is THIS phone's own batch it is judging — map the
        // flagged rows back to their tickets for the banner (a null ticket never flags).
        for (const status of answer.scans) {
          if (!status.overLimit) continue;
          const row = group.rows.find((candidate) => candidate.id === status.id);
          if (row !== undefined && row.ticketId !== null) conflictIds.add(row.ticketId);
        }
      }

      const text = await ports.packText(group.event);
      if (text !== null) {
        const pack = readEventPack(text);
        if (pack !== null) {
          const deltaText = await ports.delta(group.event, pack.createdAt);
          const delta = readDeltaAnswer(deltaText);
          if (delta === null) throw new Error("unreadable delta answer");
          // THE PACK FIRST, THEN THE MARKS (the cycle's own safety order): the merge is built
          // whole and saved whole — a failed save leaves the previous pack intact, never half
          // of one — and only then are the rows marked, so a stale pack and a marked queue can
          // never coexist. A pack that will not parse has nothing to merge into (the Setup tab
          // is already asking for a new download), and no pack means no ladder to double count,
          // so the marks below stay safe for both.
          let merged: EventPack;
          if (pack.version === 1 && delta.packVersion === 2 && ports.refreshPack !== undefined) {
            const refreshed = readEventPack(await ports.refreshPack(group.event));
            if (
              refreshed === null ||
              refreshed.version !== 2 ||
              refreshed.event.id !== group.event ||
              Date.parse(refreshed.createdAt) < Date.parse(delta.next)
            ) {
              throw new Error("invalid replacement event pack");
            }
            merged = refreshed;
          } else {
            merged = mergePackDelta(pack, delta);
          }
          if (merged.version === 2) {
            const ledgerIds = new Set(merged.scans.map((scan) => scan.id));
            for (const row of group.rows) {
              if (row.entries > 0 && !ledgerIds.has(row.id)) {
                throw new Error("acknowledged admission missing from ledger");
              }
            }
          }
          if (localReversals.size > 0 && (merged.version !== 2 || [...localReversals].some(([scanId, id]) => !merged.reversals?.some((reversal) => reversal.scanId === scanId && reversal.id === id)))) {
            throw new Error("Offline reversal missing from authoritative ledger");
          }
          await ports.savePack(group.event, writeEventPack(merged));
          reversalsConfirmed = true;
          report.merged.push(group.event);
          report.lastSync = delta.next;
        }
      }
      if (report.lastSync === null && lastAnswer !== null) report.lastSync = lastAnswer.next;

      if (localReversals.size > 0 && !reversalsConfirmed) throw new Error("Offline reversal requires pack reconciliation");
      if (group.rows.length > 0) {
        await ports.markSynced(
          group.rows.map((row) => row.id),
          Date.now(),
        );
      }
      report.events.push(group.event);
    } catch {
      // THE QUEUE RULE (DECISION 7): a failure anywhere leaves this event's rows pending and
      // its pack untouched. Idempotency makes the next tick's retry free.
      report.failed += 1;
    }
  }

  report.conflicts = [...conflictIds];
  try {
    report.pending = (await ports.unsynced()).length;
  } catch {
    // The recount is a courtesy; the opening count stands.
  }
  return report;
}
