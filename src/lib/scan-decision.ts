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

  // Step 4: the revocation list. Voided wins over the entry count — an anulled pass is
  // anulled, however many entries it still "has". The earlier admissions still ride along
  // (DECISION 9: the red screens answer "when, where, by whom" for all_used AND voided).
  if (ticket.voided) {
    return {
      kind: "voided",
      ticketId,
      eventId,
      allowance: ticket.entries,
      info: ticketInfo(pack, ticket),
      admissions: mergeAdmissions(pack, ticketId, ownScans),
    };
  }

  // Step 5: the pack's truth plus this device's own UNSYNCED admissions. A row the sync door
  // confirmed is already inside the pack's scans (the pack door ships EVERY admission — the
  // double-count pin 3.4 Part 1 wrote into its own body), so counting a synced row here too
  // would turn guests away. §6.3's own words: "pack + synced changes + this device's own
  // unsynced admissions". Step 6 above keeps the WHOLE log: a ticket the pack cannot vouch
  // for never rides the pack's scans, so this phone's log stays its only record.
  const packUsed = ticket.used + sumPackScans(pack, ticketId);
  const used = packUsed + sumEntries(ownUnsynced(ownScans));
  const allowance = Math.min(ticket.entries, signedEntries);
  if (used >= allowance) {
    return {
      kind: "all_used",
      ticketId,
      eventId,
      used,
      allowance,
      info: ticketInfo(pack, ticket),
      admissions: mergeAdmissions(pack, ticketId, ownScans),
    };
  }

  // Step 7: one entry left admits on scan (every normal ticket); two or more open the sheet.
  if (allowance - used >= 2) {
    return { kind: "entry_sheet", ticketId, eventId, used, allowance, info: ticketInfo(pack, ticket) };
  }
  return {
    kind: "admitted",
    ticketId,
    eventId,
    used: used + 1,
    allowance,
    admitted: 1,
    info: ticketInfo(pack, ticket),
    notInPack: false,
  };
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
  outcome: "admitted" | "cancelled" | "all_used" | "voided" | "forged" | "invalid" | "wrong_event";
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
};

/** Everything a scan's record needs that the outcome does not already carry. */
export type ScanLogContext = {
  id: string;
  scannedAt: number;
  gate: string | null;
  staff: string | null;
  deviceId: string | null;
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
        outcome: "admitted",
        ticketId: outcome.ticketId,
        eventId: outcome.eventId,
        entries: outcome.admitted,
        allowance: outcome.allowance,
        notInPack: outcome.notInPack,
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
  return rows.reduce((sum, row) => sum + row.entries, 0);
}

function sumPackScans(pack: EventPack, ticketId: string): number {
  return pack.scans.reduce((sum, scan) => sum + (scan.ticket === ticketId ? scan.entries : 0), 0);
}

function admissionsOf(rows: readonly ScanRecord[]): Admission[] {
  return rows
    .filter((row) => row.entries > 0)
    .map((row) => ({ at: row.scannedAt, gate: row.gate ?? null, staff: row.staff ?? null, entries: row.entries, own: true }))
    .sort((a, b) => b.at - a.at);
}

/** This device's UNSYNCED rows: a synced row arrives on the next pack (the door ships every
 * admission), so the ladder and the red screens' lists must not carry it twice. */
function ownUnsynced(rows: readonly ScanRecord[]): ScanRecord[] {
  return rows.filter((row) => row.syncedAt == null);
}

/** The red screens' list: the pack's scans of this ticket plus this device's own UNSYNCED
 * admissions, newest first (a synced own row is the pack's to show, not ours twice). */
function mergeAdmissions(pack: EventPack, ticketId: string, ownScans: readonly ScanRecord[]): Admission[] {
  const fromPack = pack.scans
    .filter((scan) => scan.ticket === ticketId)
    .map((scan) => ({
      at: Date.parse(scan.at),
      gate: scan.gate,
      staff: scan.staff,
      entries: scan.entries,
      own: false,
    }));
  return [...fromPack, ...admissionsOf(ownUnsynced(ownScans))].sort((a, b) => b.at - a.at);
}
