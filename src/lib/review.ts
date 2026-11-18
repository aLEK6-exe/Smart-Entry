// The organizer's review of a buyer's payment (step 2.5, ORD-08 with ORD-10's reason): which orders
// are reviewable, what a rejection's reason may look like, and what the review functions raise
// mapped to friendly keys. Pure rules, no I/O, testable without a server — the same division as
// members.ts and org-settings.ts: the page decides, this file is the decision's arithmetic.
//
// WHAT THE DATABASE OFFERS (the header is its spec — the sql-drift test pins that they agree):
//   public.approve_order(p_order, p_kid)   -> {id, status, tickets_issued} (2.6 Part 2: the approval
//                                            issues the order's tickets in the same transaction,
//                                            under the signing kid the action passes — FRD-01)
//   public.reject_order(p_order, p_reason) -> {id, status}
// Both granted to authenticated, authority = owner, manager or payment_reviewer of the order's
// event (the matrix's approve/reject row; platform admins keep going through the server). Both take
// the order row for update and re-check under the lock. Messages raised, first problem reported:
//
//   not authenticated        [28000]  no session (an expired one arrives as anon and fails here too)
//   not_allowed              [42501]  the caller has no reviewing role on the order's event; an
//                                      unknown order id answers the same, so ids cannot be probed
//   order_not_found          [P0002]  the row vanished between the first check and the lock
//   order_not_reviewable     [P0001]  not proof_submitted — nothing new to judge; approve and
//                                      reject take exactly REVIEWABLE_STATUSES
//   hold_expired             [P0001]  the deadline passed before the review landed — the same
//                                      refusal attach_payment_proof makes (one definition of
//                                      "still alive", so the page and the RPC cannot disagree);
//                                      mapped to not_reviewable: the order is simply not waiting
//   reason_invalid           [22023]  a reason that fails cleanRejectReason here (the database
//                                      re-cleans and re-counts; the action's word is never trusted)
//   kid_invalid              [22023]  a signing kid outside 1..255 — a server misconfiguration
//                                      (SIGNING_KID), never the organizer's mistake, so it reads
//                                      generic: the queue's "try again" text and the server log is
//                                      where the answer lives. The message check must outrank the
//                                      22023 catch-all below, which otherwise reads it as a
//                                      reason problem.
//
// DECISIONS (from the step's plan in requirements.md §0, Part 1):
//   * The reason is REQUIRED. ORD-10 sends the buyer the reason; an empty reason is a silent
//     rejection. ONE error key covers empty-after-clean and too-long: same field, same fix.
//   * The reason is cleaned in the bank notes' own shape (cleanMultiLine): each line cleaned like
//     one line, at most one blank line in a row, trimmed — the buyer's page renders it with
//     whitespace-pre-line, so the line breaks the organizer wrote are kept, not flattened.
//   * The badge colours and the status words are NOT duplicated here: the queue reuses
//     order-status.ts's orderBadgeTone, isOrderStatus and ORDER_STATUSES — the buyer's page and the
//     organizer's queue are one product, and a second spelling of a status is how they drift.

import { charLength, cleanMultiLine } from "@/lib/org-settings";
import { isOrderStatus, type OrderStatus } from "@/lib/order-status";

// ---------------------------------------------------------------------------
// What is reviewable
// ---------------------------------------------------------------------------

/**
 * The statuses both review functions take — exactly `proof_submitted`:
 * pending_payment has no proof to judge yet, rejected means the buyer has not sent a new one since
 * (attach_payment_proof moves it back on the re-upload), and approved/expired/voided are closed.
 */
export const REVIEWABLE_STATUSES = ["proof_submitted"] as const;

/** The queue's own default filter: the orders waiting on the organizer. */
export type ReviewableStatus = (typeof REVIEWABLE_STATUSES)[number];

/** Reads the set back from an untrusted value; the page's guard, like isOrderStatus. */
export function isReviewableStatus(value: unknown): value is ReviewableStatus {
  return value === "proof_submitted";
}

// ---------------------------------------------------------------------------
// The rejection reason
// ---------------------------------------------------------------------------

/** In characters, counted the way Postgres counts (same rule as every limit in this project). */
export const REJECT_REASON_MAX = 500;

/**
 * The organizer's reason, cleaned in the bank notes' own shape — or null when it is empty after
 * cleaning or over REJECT_REASON_MAX (reason_invalid either way; never cut short).
 */
export function cleanRejectReason(raw: unknown): string | null {
  const reason = cleanMultiLine(raw);
  if (reason === "") return null;
  if (charLength(reason) > REJECT_REASON_MAX) return null;
  return reason;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ReviewError =
  | "order_not_found"
  | "not_allowed"
  | "not_reviewable"
  | "reason_invalid"
  | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what the review functions raise to a friendly key (the messages are Part 2's to write, the
 * SQLSTATEs in the header above). The keep-out rule is members.ts's: an unknown order id reads
 * "not allowed", never "not found", so a guesser cannot learn which ids exist.
 *
 * Three cases are mapped because they can still happen without those functions:
 *   * an expired session reaches the database as "anon" and fails with 42501, so it reads as
 *     not_allowed here — the same way every action in this project treats it;
 *   * a stale hold (the deadline passed between the page's read and the press) raises hold_expired,
 *     the same refusal attach_payment_proof makes, and reads as not_reviewable — the order is not
 *     waiting, whichever of the two ways it stopped waiting;
 *   * a hold_expired from the proof RPC itself (2.3's message) lands here the same way, because
 *     the queue's re-upload path shares this one map.
 */
export function mapReviewError(error: DbError): ReviewError {
  const message = error.message ?? "";
  // kid_invalid shares reason_invalid's SQLSTATE (22023) but is nothing like it: the code would read
  // it as a reason problem and lie to the organizer. The message wins.
  if (message.includes("kid_invalid")) return "generic";
  if (message.includes("order_not_found") || error.code === "P0002") return "order_not_found";
  if (message.includes("order_not_reviewable") || message.includes("hold_expired")) {
    return "not_reviewable";
  }
  if (message.includes("reason_invalid") || error.code === "22023") return "reason_invalid";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}

// ---------------------------------------------------------------------------
// The result, read back
// ---------------------------------------------------------------------------

/** What the review functions return: enough for the page to say what happened, nothing more. */
export type ReviewResult = {
  id: string;
  status: OrderStatus;
  /**
   * How many tickets the approval issued (2.6 Part 2). Null when the result carries no count —
   * reject_order's answer, which issues nothing and says nothing.
   */
  ticketsIssued: number | null;
};

/**
 * The sceptic reader (the readOrderResult habit): a result that does not read back — a wrong uuid,
 * a status outside the enum, a tickets_issued that is not a whole number of tickets — is null,
 * because a result nobody can act on is not a result.
 */
export function readReviewResult(data: unknown): ReviewResult | null {
  if (typeof data !== "object" || data === null) return null;
  const row = data as Record<string, unknown>;
  const { id, status } = row;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    return null;
  }
  if (!isOrderStatus(status)) return null;
  // tickets_issued: absent means reject's answer (null); present means it must be a whole number of
  // tickets — anything else is a drifted shape, and a drifted shape is refused whole.
  if ("tickets_issued" in row) {
    const count = row.tickets_issued;
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return null;
    return { id, status, ticketsIssued: count };
  }
  return { id, status, ticketsIssued: null };
}
