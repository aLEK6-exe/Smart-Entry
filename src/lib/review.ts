// The organizer's review of a buyer's payment (step 2.5, ORD-08 with ORD-10's reason): which orders
// are reviewable, what a rejection's reason may look like, and what the review functions raise
// mapped to friendly keys. Pure rules, no I/O, testable without a server — the same division as
// members.ts and org-settings.ts: the page decides, this file is the decision's arithmetic.
// Step 2.8 Part 3 added the HOLD DOORS to this file's business (mapHoldError/readHoldResult below):
// extend_order_hold and reopen_expired_order are the queue's doors too, their map lives beside the
// reviews' map, and one file keeps "what the queue's presses raise" in one place. Step 2.9 Part 4
// added the VOID DOOR the same way (mapVoidError/cleanVoidReason/readVoidResult): void_order is
// the queue's door on an approved row, and its map lives beside the others for the same reason.
//
// WHAT THE DATABASE OFFERS (the header is its spec — the sql-drift test pins that they agree):
//   public.approve_order(p_order, p_kid)   -> {id, status, tickets_issued} (2.6 Part 2: the approval
//                                            issues the order's tickets in the same transaction,
//                                            under the signing kid the action passes — FRD-01)
//   public.reject_order(p_order, p_reason) -> {id, status}
//   public.extend_order_hold(p_order)      -> {id, status} (2.8 Part 2: status UNCHANGED, the
//                                            deadline now + the event's current hold_minutes)
//   public.reopen_expired_order(p_order)   -> {id, status} (2.8 Part 2: status RESTORED — the
//                                            evidence-ruled word, proof_submitted or
//                                            pending_payment, never stored anywhere)
// All four granted to authenticated, authority = owner, manager or payment_reviewer of the
// order's event (the matrix's row; platform admins keep going through the server). All take the
// order row for update and re-check under the lock. Messages raised by the reviews, first problem
// reported:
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
//     order-status-tone.ts's orderStatusTone and order-status.ts's isOrderStatus and
//     ORDER_STATUSES — the buyer's page and the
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

// ---------------------------------------------------------------------------
// The void door (step 2.9, Part 2, ORD-12): void_order
// ---------------------------------------------------------------------------

/**
 * What the void door raises, mapped to the organizer's words (the SQLSTATEs and the exact
 * messages are the migration header's spec — void_order.test.sql proves the database,
 * void-order-sql.test.ts pins that this map and that header agree). The words differ from the
 * reviews' in one place each: the door's reason_invalid means "over 500" only (the reason is
 * OPTIONAL — a blank cleans to unset, never a refusal), so it reads reason_too_long here and
 * the reject's "write a reason" text never lies under the void's button; and the authority word
 * is void_not_allowed because the void's set is owner/manager (the reviews' shared not_allowed
 * text speaks of reviewing payments, which is not what was refused).
 */
export type VoidError =
  | "order_not_found"
  | "void_not_allowed"
  | "order_not_voidable" // not 'approved' — an already-voided order answers the same, honestly
  | "reason_too_long" // a written reason over 500 after cleaning; blank is NEVER this
  | "generic";

/** Maps what void_order raises to a friendly key. The keep-out rule is the reviews'. */
export function mapVoidError(error: DbError): VoidError {
  const message = error.message ?? "";
  if (message.includes("order_not_found") || error.code === "P0002") return "order_not_found";
  if (message.includes("order_not_voidable")) return "order_not_voidable";
  if (message.includes("reason_invalid")) return "reason_too_long";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "void_not_allowed";
  }
  return "generic";
}

/**
 * The void's reason, cleaned in the reject's own shape but with the reject's ONE branch
 * deliberately not copied: the reason is OPTIONAL (ORD-12 asks for none), so empty-after-clean
 * answers `{ ok: true, reason: null }` — "unset", the word the door's audit metadata writes —
 * and only a reason over 500 characters (counted in code points, the way Postgres counts,
 * refused whole and never cut short) is refused.
 */
export function cleanVoidReason(raw: unknown): { ok: true; reason: string | null } | { ok: false } {
  const reason = cleanMultiLine(raw);
  if (reason === "") return { ok: true, reason: null };
  if (charLength(reason) > REJECT_REASON_MAX) return { ok: false };
  return { ok: true, reason };
}

/** What the void door returns: the row's id, the status it wrote, and how many tickets died. */
export type VoidResult = {
  id: string;
  /** Always 'voided' from this door — the reader refuses any other word. */
  status: "voided";
  /** How many tickets the void revoked (2.9 Part 2): a whole count, read once, never re-queried. */
  ticketsVoided: number;
};

/**
 * The sceptic reader (the readReviewResult habit): a result that does not read back — a wrong
 * uuid, a status that is not exactly 'voided' (the only word this door ever writes; anything
 * else is a drifted shape), a tickets_voided that is not a whole number — is null, and the
 * action answers generic rather than act on a shape nobody can name.
 */
export function readVoidResult(data: unknown): VoidResult | null {
  if (typeof data !== "object" || data === null) return null;
  const row = data as Record<string, unknown>;
  const { id, status, tickets_voided } = row;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    return null;
  }
  if (status !== "voided") return null;
  if (typeof tickets_voided !== "number" || !Number.isInteger(tickets_voided) || tickets_voided < 0) {
    return null;
  }
  return { id, status, ticketsVoided: tickets_voided };
}

// ---------------------------------------------------------------------------
// The hold doors (step 2.8, Part 3): extend and reopen
// ---------------------------------------------------------------------------

/**
 * What the hold doors raise, mapped to the organizer's words (the SQLSTATEs and the exact messages
 * are the migration header's spec — hold_doors.test.sql proves the database, hold-doors-sql.test.ts
 * pins that this map and that header agree). The two doors share the authority and the
 * not-found words with the reviews; only the state words differ.
 */
export type HoldError =
  | "order_not_found"
  | "not_allowed"
  | "not_holding" // extend: the order has no live hold (approved, expired or voided)
  | "hold_elapsed" // extend: the deadline passed between the read and the press — the minute window
  | "not_expired" // reopen: not expired (a live order, or elapsed-but-unflipped — the minute window)
  | "event_not_on_sale" // reopen: the event ended, closed or its org was suspended
  | "sold_out" // reopen: the entries the expiry released were taken by other buyers
  | "generic";

/**
 * Maps what extend_order_hold and reopen_expired_order raise to a friendly key. The keep-out rule is
 * the reviews' (an unknown id reads "not allowed"), and the reviews' shared words land the same way
 * here: an expired session (42501 as anon) reads not_allowed, and order_not_found after the lock is
 * the same stale press it always was.
 *
 * The 22023 catch-all of mapReviewError has no twin here on purpose: the hold doors raise no 22023
 * of their own (there is no reason to clean and no kid to check), so a 22023 reaching this map is a
 * shape nobody planned — generic, the word for "we do not know what happened".
 */
export function mapHoldError(error: DbError): HoldError {
  const message = error.message ?? "";
  if (message.includes("order_not_found") || error.code === "P0002") return "order_not_found";
  if (message.includes("order_not_holding")) return "not_holding";
  if (message.includes("hold_expired")) return "hold_elapsed";
  if (message.includes("order_not_expired")) return "not_expired";
  if (message.includes("event_not_on_sale")) return "event_not_on_sale";
  if (message.includes("sold_out")) return "sold_out";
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

/**
 * What the hold doors return, read sceptically: {id, status} — the UNCHANGED status on extend (the
 * row's own word, so the page can prove nothing else moved), the RESTORED one on reopen. The shape
 * is the reviews' answer minus the count the reviews never send here, so the reader is the reviews'
 * reader: a hold result that does not read back is null, exactly a review result that does not.
 */
export function readHoldResult(data: unknown): ReviewResult | null {
  return readReviewResult(data);
}
