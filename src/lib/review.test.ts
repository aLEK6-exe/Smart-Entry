import { describe, expect, it } from "vitest";
import {
  REJECT_REASON_MAX,
  REVIEWABLE_STATUSES,
  cleanRejectReason,
  cleanVoidReason,
  isReviewableStatus,
  mapHoldError,
  mapReviewError,
  mapVoidError,
  readHoldResult,
  readReviewResult,
  readVoidResult,
} from "./review";
import { ORDER_STATUSES } from "./order-status";

describe("REVIEWABLE_STATUSES / isReviewableStatus", () => {
  it("is exactly proof_submitted, the one status with something new to judge", () => {
    expect([...REVIEWABLE_STATUSES]).toEqual(["proof_submitted"]);
  });

  it("accepts the one status and refuses the other five and everything else", () => {
    expect(isReviewableStatus("proof_submitted")).toBe(true);
    for (const status of ORDER_STATUSES) {
      if (status === "proof_submitted") continue;
      expect(isReviewableStatus(status)).toBe(false);
    }
    expect(isReviewableStatus("Proof_Submitted")).toBe(false);
    expect(isReviewableStatus("")).toBe(false);
    expect(isReviewableStatus(null)).toBe(false);
    expect(isReviewableStatus({})).toBe(false);
  });
});

describe("cleanRejectReason", () => {
  it("keeps a plain reason as typed, only trimmed", () => {
    expect(cleanRejectReason("  El comprobante no se lee.  ")).toBe("El comprobante no se lee.");
  });

  it("cleans each line like one line and keeps the line breaks (the page renders pre-line)", () => {
    expect(cleanRejectReason("El monto no coincide.\n\nConseguí la captura completa.")).toBe(
      "El monto no coincide.\n\nConseguí la captura completa.",
    );
  });

  it("collapses runs of blank lines to one and trims the ends", () => {
    expect(cleanRejectReason("Uno\n\n\n\nDos\n")).toBe("Uno\n\nDos");
    expect(cleanRejectReason("\n\n  Uno  \n")).toBe("Uno");
  });

  it("blanks control characters (a line of them disappears with the trim)", () => {
    expect(cleanRejectReason("Uno\x00Dos")).toBe("Uno Dos");
    expect(cleanRejectReason("\x01\x02")).toBeNull();
  });

  it("refuses an empty or spaces-only reason: the reason is required, not optional", () => {
    expect(cleanRejectReason("")).toBeNull();
    expect(cleanRejectReason("   \n\t  ")).toBeNull();
    expect(cleanRejectReason(null)).toBeNull();
    expect(cleanRejectReason(42)).toBeNull();
  });

  it("accepts exactly the limit, in characters the way Postgres counts", () => {
    const reason = "a".repeat(REJECT_REASON_MAX);
    expect(cleanRejectReason(reason)).toBe(reason);
    // 500 code points that are TWO UTF-16 units each: still 500 characters, still accepted.
    const emoji = "😀".repeat(REJECT_REASON_MAX);
    expect(cleanRejectReason(emoji)).toBe(emoji);
  });

  it("refuses a too-long reason whole, never cuts it short", () => {
    const tooLong = "a".repeat(REJECT_REASON_MAX + 1);
    expect(cleanRejectReason(tooLong)).toBeNull();
    // The count is in characters the way Postgres counts them (code points, not UTF-16 units):
    // 501 emoji are 501 characters — one over the limit, twice the bytes.
    expect(cleanRejectReason("😀".repeat(REJECT_REASON_MAX + 1))).toBeNull();
  });
});

describe("mapReviewError", () => {
  it("maps every message Part 2 will raise (the sql-drift test pins that they agree)", () => {
    expect(mapReviewError({ message: "order_not_found" })).toBe("order_not_found");
    expect(mapReviewError({ message: "order_not_reviewable" })).toBe("not_reviewable");
    expect(mapReviewError({ message: "reason_invalid" })).toBe("reason_invalid");
    expect(mapReviewError({ message: "not allowed" })).toBe("not_allowed");
    expect(mapReviewError({ message: "not authenticated" })).toBe("not_allowed");
  });

  it("maps by SQLSTATE when the message is not ours", () => {
    expect(mapReviewError({ code: "P0002", message: "something else" })).toBe("order_not_found");
    expect(mapReviewError({ code: "22023", message: "something else" })).toBe("reason_invalid");
    expect(mapReviewError({ code: "42501", message: "" })).toBe("not_allowed");
    // An expired session arrives as anon and fails with 42501: not_allowed, the house rule.
    expect(mapReviewError({ code: "28000", message: "" })).toBe("not_allowed");
  });

  it("reads a stale hold as not_reviewable (an expired order is exactly that)", () => {
    expect(mapReviewError({ message: "hold_expired" })).toBe("not_reviewable");
  });

  it("reads kid_invalid as generic although it shares reason_invalid's SQLSTATE", () => {
    // A server misconfiguration (SIGNING_KID), not the organizer's mistake: the message must
    // outrank the 22023 catch-all, which would read it as a reason problem and lie.
    expect(mapReviewError({ message: "kid_invalid", code: "22023" })).toBe("generic");
    expect(mapReviewError({ message: "kid_invalid" })).toBe("generic");
  });

  it("says generic for anything it does not know", () => {
    expect(mapReviewError({})).toBe("generic");
    expect(mapReviewError({ message: "connection refused" })).toBe("generic");
  });
});

describe("readReviewResult", () => {
  const ID = "00000000-0000-0000-0000-000000000001";

  it("reads back what the functions return", () => {
    expect(readReviewResult({ id: ID, status: "approved" })).toEqual({
      id: ID,
      status: "approved",
      ticketsIssued: null,
    });
    expect(readReviewResult({ id: ID, status: "rejected" })).toEqual({ id: ID, status: "rejected", ticketsIssued: null });
  });

  it("reads the approval's count, and only as a whole number of tickets", () => {
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: 3 })).toEqual({
      id: ID,
      status: "approved",
      ticketsIssued: 3,
    });
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: 0 })).toEqual({
      id: ID,
      status: "approved",
      ticketsIssued: 0,
    });
    // A count that is not a whole number of tickets is a drifted shape, and a drifted shape is
    // refused whole — the same scepticism as a wrong uuid.
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: "3" })).toBeNull();
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: 1.5 })).toBeNull();
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: -1 })).toBeNull();
    expect(readReviewResult({ id: ID, status: "approved", tickets_issued: null })).toBeNull();
  });

  it("refuses a wrong uuid, a status outside the enum, and shapes that are not rows", () => {
    expect(readReviewResult({ id: "not-a-uuid", status: "approved" })).toBeNull();
    // A uuid the database never writes back: the text form is lower-case, like Postgres's.
    expect(readReviewResult({ id: "0F8FAD5B-D9CB-469F-A165-70867728950E", status: "approved" })).toBeNull();
    expect(readReviewResult({ id: ID, status: "APPROVED" })).toBeNull();
    expect(readReviewResult({ id: ID, status: "waiting" })).toBeNull();
    expect(readReviewResult(null)).toBeNull();
    expect(readReviewResult("approved")).toBeNull();
    expect(readReviewResult({})).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The hold doors (step 2.8): extend and reopen
// ---------------------------------------------------------------------------

describe("mapHoldError", () => {
  it("maps every word the doors raise to the organizer's own key", () => {
    expect(mapHoldError({ message: "order_not_holding" })).toBe("not_holding");
    expect(mapHoldError({ message: "hold_expired" })).toBe("hold_elapsed");
    expect(mapHoldError({ message: "order_not_expired" })).toBe("not_expired");
    expect(mapHoldError({ message: "event_not_on_sale" })).toBe("event_not_on_sale");
    expect(mapHoldError({ message: "sold_out" })).toBe("sold_out");
    expect(mapHoldError({ message: "order_not_found" })).toBe("order_not_found");
    expect(mapHoldError({ message: "not allowed" })).toBe("not_allowed");
    expect(mapHoldError({ message: "not authenticated" })).toBe("not_allowed");
  });

  it("keeps the keep-out rule: an unknown id reads not allowed, never not found", () => {
    // The doors raise not allowed for an unknown order (the probe-proof rule), so a stranger
    // learns nothing from the message either.
    expect(mapHoldError({ code: "42501", message: "not allowed" })).toBe("not_allowed");
  });

  it("reads an expired session the way every action does", () => {
    expect(mapHoldError({ code: "28000", message: "not authenticated" })).toBe("not_allowed");
    expect(mapHoldError({ code: "42501", message: null })).toBe("not_allowed");
  });

  it("answers generic for the unplanned, and nothing else", () => {
    expect(mapHoldError({ message: null })).toBe("generic");
    expect(mapHoldError({ code: "XX999", message: "a door nobody wrote" })).toBe("generic");
  });

  it("never maps the reviews' words: reason_invalid and kid_invalid are not hold problems", () => {
    // The hold doors raise no 22023 of their own (no reason to clean, no kid to check), so a
    // review-shaped failure reaching this map is nobody's plan — generic, not reason_invalid.
    expect(mapHoldError({ message: "reason_invalid" })).toBe("generic");
    expect(mapHoldError({ message: "kid_invalid" })).toBe("generic");
  });
});

describe("readHoldResult", () => {
  const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("reads the doors' answer: an id and a status, and nothing else rides along", () => {
    expect(readHoldResult({ id: ID, status: "proof_submitted" })).toEqual({
      id: ID,
      status: "proof_submitted",
      ticketsIssued: null,
    });
    expect(readHoldResult({ id: ID, status: "pending_payment" })).toEqual({
      id: ID,
      status: "pending_payment",
      ticketsIssued: null,
    });
  });

  it("refuses a wrong uuid, a status outside the enum, and shapes that are not rows", () => {
    expect(readHoldResult({ id: "not-a-uuid", status: "expired" })).toBeNull();
    expect(readHoldResult({ id: ID, status: "HOLDING" })).toBeNull();
    expect(readHoldResult({ id: ID, status: "waiting" })).toBeNull();
    expect(readHoldResult(null)).toBeNull();
    expect(readHoldResult("expired")).toBeNull();
    expect(readHoldResult({})).toBeNull();
  });

  it("judges a stray tickets_issued with the reviews' own scepticism", () => {
    // One reader, one rule: readHoldResult IS readReviewResult, so a drifted count is judged
    // exactly the way an approval's answer is — a whole number reads, anything else is refused.
    expect(readHoldResult({ id: ID, status: "proof_submitted", tickets_issued: 3 })).toEqual({
      id: ID,
      status: "proof_submitted",
      ticketsIssued: 3,
    });
    expect(readHoldResult({ id: ID, status: "proof_submitted", tickets_issued: "3" })).toBeNull();
    expect(readHoldResult({ id: ID, status: "proof_submitted", tickets_issued: null })).toBeNull();
  });
});

describe("cleanVoidReason (step 2.9, Part 4)", () => {
  it("keeps a written reason as cleaned, and answers null for the blank one", () => {
    expect(cleanVoidReason("  el pago nunca llegó  ")).toEqual({ ok: true, reason: "el pago nunca llegó" });
    // The one branch not copied from the reject: the reason is OPTIONAL, so empty is unset,
    // never a refusal — the door's metadata writes the same word ('unset').
    expect(cleanVoidReason("")).toEqual({ ok: true, reason: null });
    expect(cleanVoidReason("   \n  ")).toEqual({ ok: true, reason: null });
    expect(cleanVoidReason(undefined)).toEqual({ ok: true, reason: null });
    expect(cleanVoidReason(null)).toEqual({ ok: true, reason: null });
    expect(cleanVoidReason(7)).toEqual({ ok: true, reason: null });
  });

  it("accepts exactly the limit and refuses a longer reason whole, never cut short", () => {
    const atLimit = "a".repeat(REJECT_REASON_MAX);
    expect(cleanVoidReason(atLimit)).toEqual({ ok: true, reason: atLimit });
    // Counted in characters the way Postgres counts (code points), like the reject's own rule.
    const overLimit = "🎉".repeat(REJECT_REASON_MAX + 1);
    expect(cleanVoidReason(overLimit)).toEqual({ ok: false });
  });

  it("cleans the shape the reject cleans: lines, blank-line runs, control characters", () => {
    const reason = cleanVoidReason("line one\r\n\r\n\r\n  \nline two  ");
    expect(reason).toEqual({ ok: true, reason: "line one\n\nline two" });
  });
});

describe("mapVoidError", () => {
  it("maps every word the door raises (the sql-drift test pins that they agree)", () => {
    expect(mapVoidError({ message: "order_not_voidable" })).toBe("order_not_voidable");
    // The door's reason_invalid means "over 500" only (the reason is optional): the reject's
    // "write a reason" text must never lie under the void's button, so the key is its own.
    expect(mapVoidError({ message: "reason_invalid", code: "22023" })).toBe("reason_too_long");
    expect(mapVoidError({ message: "not allowed", code: "42501" })).toBe("void_not_allowed");
    expect(mapVoidError({ message: "not authenticated", code: "28000" })).toBe("void_not_allowed");
    expect(mapVoidError({ code: "P0002", message: "no row" })).toBe("order_not_found");
  });

  it("reads an expired session the way every action does, and refuses the unplanned", () => {
    expect(mapVoidError({ code: "42501", message: "permission denied for function void_order" })).toBe(
      "void_not_allowed",
    );
    expect(mapVoidError({ code: "28000", message: null })).toBe("void_not_allowed");
    expect(mapVoidError({ code: "22023", message: "something else entirely" })).toBe("generic");
    expect(mapVoidError({ message: null })).toBe("generic");
  });

  it("never maps the reviews' or the holds' words: those are not void problems", () => {
    expect(mapVoidError({ message: "order_not_reviewable" })).toBe("generic");
    expect(mapVoidError({ message: "hold_expired" })).toBe("generic");
    expect(mapVoidError({ message: "kid_invalid" })).toBe("generic");
  });
});

describe("readVoidResult", () => {
  const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("reads the door's answer: the row, the status it wrote, and the count", () => {
    expect(readVoidResult({ id: ID, status: "voided", tickets_voided: 4 })).toEqual({
      id: ID,
      status: "voided",
      ticketsVoided: 4,
    });
    expect(readVoidResult({ id: ID, status: "voided", tickets_voided: 0 })).toEqual({
      id: ID,
      status: "voided",
      ticketsVoided: 0,
    });
  });

  it("refuses a wrong uuid, a status outside the enum, and shapes that are not rows", () => {
    expect(readVoidResult({ id: "not-a-uuid", status: "voided", tickets_voided: 1 })).toBeNull();
    expect(readVoidResult({ id: ID, status: "holding", tickets_voided: 1 })).toBeNull();
    expect(readVoidResult(null)).toBeNull();
    expect(readVoidResult("voided")).toBeNull();
    expect(readVoidResult({})).toBeNull();
  });

  it("refuses a count it cannot vouch for", () => {
    expect(readVoidResult({ id: ID, status: "voided", tickets_voided: "4" })).toBeNull();
    expect(readVoidResult({ id: ID, status: "voided", tickets_voided: -1 })).toBeNull();
    expect(readVoidResult({ id: ID, status: "voided", tickets_voided: 1.5 })).toBeNull();
    expect(readVoidResult({ id: ID, status: "voided" })).toBeNull();
  });
});
