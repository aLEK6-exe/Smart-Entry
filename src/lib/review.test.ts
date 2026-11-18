import { describe, expect, it } from "vitest";
import {
  REJECT_REASON_MAX,
  REVIEWABLE_STATUSES,
  cleanRejectReason,
  isReviewableStatus,
  mapReviewError,
  readReviewResult,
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
