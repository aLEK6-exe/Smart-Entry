// Scan decision (requirements §6.3), spike subset: steps 1-3 come from verifyTicketToken,
// step 5 (entries left) from this device's own log. There is no event pack yet, so no
// voided list and no "not in pack" amber. The spike admits one entry per scan; the entry
// sheet for group passes (SCN-21) comes in Phase 3.

import type { TokenFailure, VerifyResult } from "@/lib/ticket-token";

export type ScanOutcome =
  | { kind: "admitted"; ticketId: string; eventId: string; used: number; allowance: number }
  | { kind: "all_used"; ticketId: string; eventId: string; used: number; allowance: number }
  | { kind: "invalid" }
  | { kind: "forged" }
  | { kind: "wrong_event" };

/** One row of the local scan log. Never contains the raw token (it is a bearer secret). */
export type ScanRecord = {
  id: string;
  scannedAt: number;
  outcome: ScanOutcome["kind"];
  ticketId: string | null;
  eventId: string | null;
  /** Entries admitted by this scan: 1 for "admitted", otherwise 0. */
  entries: number;
  allowance: number | null;
};

const FAILURE_KIND: Record<TokenFailure, "invalid" | "forged" | "wrong_event"> = {
  malformed: "invalid",
  unknown_kid: "forged",
  bad_signature: "forged",
  wrong_event: "wrong_event",
};

/** @param usedBefore entries already admitted for this ticket on this device. */
export function decideScan(result: VerifyResult, usedBefore: number): ScanOutcome {
  if (!result.ok) {
    return { kind: FAILURE_KIND[result.reason] };
  }
  const { ticketId, eventId, entries: allowance } = result.claims;
  if (usedBefore >= allowance) {
    return { kind: "all_used", ticketId, eventId, used: usedBefore, allowance };
  }
  return { kind: "admitted", ticketId, eventId, used: usedBefore + 1, allowance };
}

export function toScanRecord(outcome: ScanOutcome, id: string, scannedAt: number): ScanRecord {
  if (outcome.kind === "admitted" || outcome.kind === "all_used") {
    return {
      id,
      scannedAt,
      outcome: outcome.kind,
      ticketId: outcome.ticketId,
      eventId: outcome.eventId,
      entries: outcome.kind === "admitted" ? 1 : 0,
      allowance: outcome.allowance,
    };
  }
  return { id, scannedAt, outcome: outcome.kind, ticketId: null, eventId: null, entries: 0, allowance: null };
}
