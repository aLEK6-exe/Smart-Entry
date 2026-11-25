// The offline scan decision (3.3, §6.3 steps 1-7) — ONE pure ladder over the event pack and
// this device's own unsynced admissions. Steps 1-3 (structure, key and signature, event match)
// run inside verifyTicketToken with the PACK's keys and the PACK's event id (verifyWithPack
// composes them); this file owns everything after the signature:
//
//   4. voided in the pack's revocation list (= tickets.status, 2.9's decision)?  red: VOIDED.
//   5. entries used = the pack's truth (ticket.used + the pack's scans of this ticket) plus
//      this device's own unsynced admissions. Nothing left?  red: ALL ENTRIES USED, with the
//      earlier admissions (time · gate · staff) so the door can judge.
//   6. not in the pack but the signature is good?  amber: NOT IN PACK — the allowance comes
//      from the SIGNED QR (§6.1) and the used count from this device's own log alone; nothing
//      is admitted until staff resolve it (DECISION 6).
//   7. otherwise green: exactly one entry left admits on scan; two or more open the ENTRY
//      SHEET (SCN-21) — nothing is admitted until staff tap, and the tap writes the record.
//
// THE ALLOWANCE, in pack and QR alike, is fixed at issue and signed; both numbers are the same
// number or something is broken. If they ever disagree, the SMALLER one wins — the safe lie is
// admitting less, never more (SCN-24's own rule, applied one level down).
//
// 3.5 grows the same ladder one door wider, never a second one: decideLookupTicket walks steps
// 4-7 for a ticket the pack vouches for WITHOUT a token (the manual lookup's picked match,
// SCN-09 — the allowance is the pack's word alone, and the sheet owns every admission), and the
// manual admission's record carries `manual_admitted` — schema v0's own enum word, already
// summed by the server's ledger (3.5 Part 1's door). A typed ticket code runs the CAMERA's
// ladder unchanged (verifyWithPack + decideScan): a typed code answers exactly what the camera
// would have said, so it writes exactly the camera's words too.
//
// The raw token NEVER enters a record (a bearer secret, SCN-07); records carry ids, counts,
// the gate, the staff member and the device — everything 3.4's sync and 3.6's report need.

import type { EventPack, EventPackTicket } from "@/lib/event-pack";
import { packVerifyKeys } from "@/lib/scan-keys";
import { verifyTicketToken, type TokenFailure, type VerifyResult } from "@/lib/ticket-token";

/** What the result screens show about the ticket: the pack's own words for type and perk. */
export type TicketInfo = {
  typeName: string;
  holder: string;
  perk: string | null;
};

/** One earlier admission of a ticket, for the red screens' "when, where, by whom". */
export type Admission = {
  /** Epoch milliseconds; the pack's ISO strings are parsed, the device's rows carry them. */
  at: number;
  gate: string | null;
  staff: string | null;
  entries: number;
  /** True when this device's own log is the source (unsynced, so the most honest one). */
  own: boolean;
};

export type ScanOutcome =
  | { kind: "admitted"; ticketId: string; eventId: string; used: number; allowance: number; admitted: number; info: TicketInfo | null; notInPack: boolean }
  | { kind: "entry_sheet"; ticketId: string; eventId: string; used: number; allowance: number; info: TicketInfo }
  | { kind: "not_in_pack"; ticketId: string; eventId: string; used: number; allowance: number }
  | { kind: "all_used"; ticketId: string; eventId: string; used: number; allowance: number; info: TicketInfo | null; admissions: Admission[] }
  | { kind: "voided"; ticketId: string; eventId: string; allowance: number; info: TicketInfo; admissions: Admission[] }
  | { kind: "invalid" }
  | { kind: "forged" }
  | { kind: "wrong_event" };

/** Steps 4-7's own answers for a ticket the pack vouches for: steps 1-3 already passed and
 *  the pack HAS the ticket, so not_in_pack and the signature reds cannot occur — this
 *  declared union is the pin that keeps the lookup's pick honest (a red that cannot happen
 *  is not a red the view has to handle). */
export type PackTicketOutcome = Extract<ScanOutcome, { kind: "admitted" | "entry_sheet" | "all_used" | "voided" }>;

/** A sheet that resolved without admitting anybody (SCN-25): logged, entries 0. */
export type CancelledScan = {
  kind: "cancelled";
  ticketId: string;
  eventId: string;
  allowance: number;
};

/** The outcomes that may be written to the log: every red read, every admission, a cancelled sheet. */
export type ResolvedScan = Exclude<ScanOutcome, { kind: "entry_sheet" | "not_in_pack" }> | CancelledScan;

const FAILURE_KIND: Record<TokenFailure, "invalid" | "forged" | "wrong_event"> = {
  malformed: "invalid",
  unknown_kid: "forged",
  bad_signature: "forged",
  wrong_event: "wrong_event",
};

/**
 * Steps 1-3 with the pack's own ring and event: the one composition the Scan tab needs, kept
 * here so the view never assembles a verifier by hand.
 */
export function verifyWithPack(token: string, pack: EventPack): VerifyResult {
  return verifyTicketToken(token, { keys: packVerifyKeys(pack), eventId: pack.event.id });
}

/**
 * Steps 4-7. @param ownScans this device's log rows FOR THIS TICKET (the caller fetches them
 * between the two halves, after the verifier names the ticket); rejected reads in them are
 * harmless — only `entries` is summed.
 */
export function decideScan(verified: VerifyResult, pack: EventPack, ownScans: readonly ScanRecord[]): ScanOutcome {
  if (!verified.ok) {
    return { kind: FAILURE_KIND[verified.reason] };
  }
  const { ticketId, eventId, entries: signedEntries } = verified.claims;
  const ticket = pack.tickets.find((row) => row.id === ticketId) ?? null;

  // Step 6 first in code, because "not in the pack" changes what the counts even mean: the
  // allowance is the signed QR's own word, and the used count is this device's log alone.
  if (ticket === null) {
    const used = sumEntries(ownScans);
    if (used >= signedEntries) {
      return {
        kind: "all_used",
        ticketId,
        eventId,
        used,
        allowance: signedEntries,
        info: null,
        admissions: admissionsOf(ownScans),
      };
    }
    return { kind: "not_in_pack", ticketId, eventId, used, allowance: signedEntries };
  }

  // Step 4-7 for a ticket the pack vouches for: the one ladder, walked by the camera (the
  // signed QR's own word beside the pack's) and by the lookup's picked match alike.
  return packTicketOutcome(pack, ticket, eventId, signedEntries, ownScans, true);
}

/**
 * Steps 4-7 for a ticket THE PACK VOUCHES FOR. The camera walks it with the signed QR's own
 * entry count beside the pack's (the smaller wins); the manual lookup walks it with the pack's
 * word alone and `oneLeftAdmits` false — picking a match NEVER admits on its own, the tap does
 * (SCN-09: a ticket with exactly 1 left opens the sheet with its single Admit, a group pass
 * uses the stepper; the ladder's outcomes re-used, never re-invented).
 */
function packTicketOutcome(
  pack: EventPack,
  ticket: EventPackTicket,
  eventId: string,
  signedEntries: number,
  ownScans: readonly ScanRecord[],
  oneLeftAdmits: boolean,
): PackTicketOutcome {
  // Step 4: the revocation list. Voided wins over the entry count — an anulled pass is
  // anulled, however many entries it still "has". The earlier admissions still ride along
  // (DECISION 9: the red screens answer "when, where, by whom" for all_used AND voided).
  if (ticket.voided) {
    return {
      kind: "voided",
      ticketId: ticket.id,
      eventId,
      allowance: ticket.entries,
      info: ticketInfo(pack, ticket),
      admissions: mergeAdmissions(pack, ticket.id, ownScans),
    };
  }

  // Step 5: the pack's truth plus this device's own UNSYNCED admissions. A row the sync door
  // confirmed is already inside the pack's scans (the pack door ships EVERY admission — the
  // double-count pin 3.4 Part 1 wrote into its own body), so counting a synced row here too
  // would turn guests away. §6.3's own words: "pack + synced changes + this device's own
  // unsynced admissions". Step 6 above keeps the WHOLE log: a ticket the pack cannot vouch
  // for never rides the pack's scans, so this phone's log stays its only record.
  const used = usedBelief(pack, ticket.id, ownScans);
  const allowance = Math.min(ticket.entries, signedEntries);
  if (used >= allowance) {
    return {
      kind: "all_used",
      ticketId: ticket.id,
      eventId,
      used,
      allowance,
      info: ticketInfo(pack, ticket),
      admissions: mergeAdmissions(pack, ticket.id, ownScans),
    };
  }

  // Step 7: one entry left admits on scan (the camera's rule, every normal ticket); two or
  // more open the sheet. A lookup's pick hands BOTH to the sheet — the tap admits, and the
  // sheet is where a human chose to.
  if (oneLeftAdmits && allowance - used === 1) {
    return {
      kind: "admitted",
      ticketId: ticket.id,
      eventId,
      used: used + 1,
      allowance,
      admitted: 1,
      info: ticketInfo(pack, ticket),
      notInPack: false,
    };
  }
  return { kind: "entry_sheet", ticketId: ticket.id, eventId, used, allowance, info: ticketInfo(pack, ticket) };
}

/**
 * The manual lookup's picked match (3.5, SCN-09): the ladder over the pack's own ticket, no
 * token read, the allowance the pack's word alone. The sheet owns every admission; a voided or
 * fully-used match answers its own red. @param ownScans this device's log rows FOR THIS TICKET.
 */
export function decideLookupTicket(pack: EventPack, ticketId: string, ownScans: readonly ScanRecord[]): PackTicketOutcome {
  const ticket = pack.tickets.find((row) => row.id === ticketId);
  if (ticket === undefined) {
    // A lookup match is in the pack by construction (3.5 decision 2's own words); reaching
    // here means the pack changed under the search, and the throw is the pin.
    throw new TypeError("decideLookupTicket: the ticket must be in the pack — a match is in the pack by construction");
  }
  return packTicketOutcome(pack, ticket, pack.event.id, ticket.entries, ownScans, false);
}

export type OrderAdmission = Extract<ScanOutcome, { kind: "admitted" }>;

/** SCN-26: eligible separate tickets from the same order as a successful admission.
 * No network dependency; the existing ladder remains the authority on available entries.
 * Group passes keep their own entry-sheet workflow. */
export function decideOrderAdmissions(
  pack: EventPack,
  sourceTicketId: string,
  ownRows: readonly ScanRecord[],
): OrderAdmission[] {
  const source = pack.tickets.find((ticket) => ticket.id === sourceTicketId);
  if (source === undefined || source.voided || source.entries !== 1) return [];

  const eventRows = ownRows.filter((row) => row.eventId === pack.event.id);
  const rowsByTicket = new Map<string, ScanRecord[]>();
  for (const row of eventRows) {
    if (row.ticketId === null) continue;
    const rows = rowsByTicket.get(row.ticketId) ?? [];
    rows.push(row);
    rowsByTicket.set(row.ticketId, rows);
  }

  // A reversed source admission must not authorize an order-wide action.
  if (usedBelief(pack, source.id, rowsByTicket.get(source.id) ?? []) < 1) return [];

  const ids = new Set<string>();
  for (const ticket of pack.tickets) {
    if (ids.has(ticket.id)) return [];
    ids.add(ticket.id);
  }

  const admissions: OrderAdmission[] = [];
  for (const ticket of pack.tickets) {
    if (ticket.id === source.id || ticket.order !== source.order || ticket.entries !== 1 || ticket.voided) continue;
    const outcome = packTicketOutcome(pack, ticket, pack.event.id, ticket.entries, rowsByTicket.get(ticket.id) ?? [], true);
    if (outcome.kind === "admitted" && outcome.admitted === 1 && outcome.used === 1 && outcome.allowance === 1) {
      admissions.push(outcome);
    }
  }
  return admissions;
}

/**
 * The used count the ladder believes: a PACK ticket counts the pack's maintained used + the
 * pack's scans + this device's own unsynced rows; a ticket the pack cannot vouch for falls to
 * this device's whole log (step 6's world). One reader, one rule — the lookup's match rows show
 * the same N the sheet will when the ticket is picked.
 */
export function usedBelief(pack: EventPack, ticketId: string, ownScans: readonly ScanRecord[]): number {
  const ticket = pack.tickets.find((row) => row.id === ticketId);
  if (ticket === undefined) return sumEntries(ownScans);
  return ticket.used + sumPackScans(pack, ticketId) + sumEntries(ownUnsynced(ownScans, pack));
}

/**
 * The sheet's answer (SCN-21/22/23): staff chose how many to admit. The count is bounded by
 * what the scanner believes is left (SCN-24) — a count outside 1..left throws, because the
 * stepper that produced it is the same code that enforces it.
 */
export function admitFromSheet(
  outcome: Extract<ScanOutcome, { kind: "entry_sheet" | "not_in_pack" }>,
  count: number,
): Extract<ScanOutcome, { kind: "admitted" }> {
  const left = outcome.allowance - outcome.used;
  if (!Number.isInteger(count) || count < 1 || count > left) {
    throw new RangeError(`admit ${count} of ${left} left: outside the sheet's bounds`);
  }
  return {
    kind: "admitted",
    ticketId: outcome.ticketId,
    eventId: outcome.eventId,
    used: outcome.used + count,
    allowance: outcome.allowance,
    admitted: count,
    // entry_sheet carries the pack's own words; not_in_pack has none — that IS its flag.
    info: outcome.kind === "entry_sheet" ? outcome.info : null,
    notInPack: outcome.kind === "not_in_pack",
  };
}

/** One row of the local scan log (SCN-07). Never contains the raw token (a bearer secret). */
export type ScanRecord = {
  id: string;
  scannedAt: number;
  /** The phone's own outcome vocabulary; `manual_admitted` is 3.5's word for an admission the
   *  manual lookup made (schema v0's own enum word — the door stores it verbatim, and the
   *  ledger already sums it beside 'admitted'). */
  outcome: "admitted" | "manual_admitted" | "cancelled" | "all_used" | "voided" | "forged" | "invalid" | "wrong_event";
  ticketId: string | null;
  eventId: string | null;
  /** Entries admitted by this scan: the chosen count, or 0 for every read that admitted nobody. */
  entries: number;
  allowance: number | null;
  /** True when the pack could not vouch for the ticket and staff admitted it anyway (amber). */
  notInPack: boolean;
  /** The Setup tab's gate name at scan time; rides the scan when 3.4 syncs it. */
  gate: string | null;
  /** The account's e-mail when known; null offline or after the session was lost. */
  staff: string | null;
  /** The local device id (localStorage `scan.device`); null on rows written before 3.3. */
  deviceId: string | null;
  /** When the sync door confirmed this row (3.4): epoch milliseconds. Undefined AND null both
   *  mean PENDING — rows written before 3.4 carry no field at all, and the ladder counts a
   *  row either from the pack (the merge absorbed it) or from the unsynced queue, never both. */
  syncedAt?: number | null;
  /** SCN-14: false only for records durably known never to have been uploaded.
   * Undefined is legacy/unknown and must not authorize an offline undo. */
  uploadAttempted?: boolean;
  /** Local reversal metadata preserves the original admission for audit and reconciliation. */
  localUndo?: {
    id: string;
    at: number;
    staff: string;
  };
};

/** Everything a scan's record needs that the outcome does not already carry. */
export type ScanLogContext = {
  id: string;
  scannedAt: number;
  gate: string | null;
  staff: string | null;
  deviceId: string | null;
  /** True when the MANUAL LOOKUP made this decision (3.5): the admitted case carries
   *  `manual_admitted` and never the amber flag (a lookup match is in the pack by
   *  construction). Absent means the camera's own scan — the typed-code handle included,
   *  which answers exactly what the camera would have said and writes its words too. */
  manual?: boolean;
};

/** Writes the log row of a RESOLVED scan. The sheet outcomes are not resolvable — they must
 * resolve to an admission (admitFromSheet) or a cancellation first; reaching here with one
 * is a programming error, and the throw is the pin. */
export function toScanRecord(outcome: ScanOutcome | CancelledScan, context: ScanLogContext): ScanRecord {
  if (outcome.kind === "entry_sheet" || outcome.kind === "not_in_pack") {
    throw new TypeError(`a ${outcome.kind} scan must resolve to an admission or a cancellation before it is logged`);
  }
  const base = {
    id: context.id,
    scannedAt: context.scannedAt,
    gate: context.gate,
    staff: context.staff,
    deviceId: context.deviceId,
  };
  switch (outcome.kind) {
    case "admitted":
      return {
        ...base,
        // 3.5 decision 2: a manual admission's record carries the enum's own word, and the
        // amber flag NEVER rides it — a lookup match is in the pack by construction, so there
        // is nothing amber to flag. The camera's word (and a typed code's: it answers exactly
        // what the camera would have said) stays 'admitted'.
        outcome: context.manual === true ? "manual_admitted" : "admitted",
        ticketId: outcome.ticketId,
        eventId: outcome.eventId,
        entries: outcome.admitted,
        allowance: outcome.allowance,
        notInPack: context.manual === true ? false : outcome.notInPack,
      };
    case "cancelled":
      return {
        ...base,
        outcome: "cancelled",
        ticketId: outcome.ticketId,
        eventId: outcome.eventId,
        entries: 0,
        allowance: outcome.allowance,
        notInPack: false,
      };
    case "all_used":
    case "voided":
      return {
        ...base,
        outcome: outcome.kind,
        ticketId: outcome.ticketId,
        eventId: outcome.eventId,
        entries: 0,
        allowance: outcome.allowance,
        notInPack: false,
      };
    case "forged":
    case "invalid":
    case "wrong_event":
      return { ...base, outcome: outcome.kind, ticketId: null, eventId: null, entries: 0, allowance: null, notInPack: false };
  }
}

function ticketInfo(pack: EventPack, ticket: EventPackTicket): TicketInfo {
  const type = pack.types.find((row) => row.id === ticket.type) ?? null;
  return { typeName: type?.name ?? "Unknown type", holder: ticket.holder, perk: type?.perk ?? null };
}

function sumEntries(rows: readonly ScanRecord[]): number {
  return rows.reduce((sum, row) => sum + (row.localUndo === undefined ? row.entries : 0), 0);
}

// SCN-14: original admissions remain in the pack for auditing, but confirmed
// reversals remove their entries from the active admission ledger.
function activePackScans(pack: EventPack) {
  if (pack.version !== 2) return pack.scans;
  const reversedIds = new Set((pack.reversals ?? []).map((reversal) => reversal.scanId));
  return pack.scans.filter((scan) => scan.id === undefined || !reversedIds.has(scan.id));
}

function sumPackScans(pack: EventPack, ticketId: string): number {
  return activePackScans(pack).reduce((sum, scan) => sum + (scan.ticket === ticketId ? scan.entries : 0), 0);
}

function admissionsOf(rows: readonly ScanRecord[]): Admission[] {
  return rows
    .filter((row) => row.entries > 0 && row.localUndo === undefined)
    .map((row) => ({ at: row.scannedAt, gate: row.gate ?? null, staff: row.staff ?? null, entries: row.entries, own: true }))
    .sort((a, b) => b.at - a.at);
}

/** This device's UNSYNCED rows: a synced row arrives on the next pack (the door ships every
 * admission), so the ladder and the red screens' lists must not carry it twice. */
function ownUnsynced(rows: readonly ScanRecord[], pack?: EventPack): ScanRecord[] {
  // SCN-14: version 2 identifies every server admission. A local row already
  // represented in the pack must not count again, even before markSynced runs.
  // Include reversed admissions in this set so a pending original cannot
  // accidentally reinstate entries that the server has already restored.
  const knownIds = new Set(pack?.version === 2 ? pack.scans.map((scan) => scan.id) : []);
  return rows.filter((row) => row.syncedAt == null && !knownIds.has(row.id));
}

/** The red screens' list: the pack's scans of this ticket plus this device's own UNSYNCED
 * admissions, newest first (a synced own row is the pack's to show, not ours twice). */
function mergeAdmissions(pack: EventPack, ticketId: string, ownScans: readonly ScanRecord[]): Admission[] {
  const fromPack = activePackScans(pack)
    .filter((scan) => scan.ticket === ticketId)
    .map((scan) => ({
      at: Date.parse(scan.at),
      gate: scan.gate,
      staff: scan.staff,
      entries: scan.entries,
      own: false,
    }));
  return [...fromPack, ...admissionsOf(ownUnsynced(ownScans, pack))].sort((a, b) => b.at - a.at);
}
