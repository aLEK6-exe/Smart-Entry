import { describe, expect, it } from "vitest";
import {
  EMAIL_STATUSES,
  EMAIL_TYPES,
  ORDER_LINKS_COOLDOWN_MS,
  isEmailStatus,
  isEmailType,
  readEmailLogRows,
} from "@/lib/email-log";

const ID = "9f1c2b34-5678-4a9b-8cde-f01234567890";
const ID2 = "8e0b1a23-4567-4a9b-8cde-f01234567890";

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: ID,
    type: "tickets",
    status: "sent",
    provider_id: "re_abc123",
    error: null,
    created_at: "2026-11-18T06:00:00+00:00",
    ...overrides,
  };
}

describe("the enums", () => {
  it("know the five types this product sends and nothing else", () => {
    expect(EMAIL_TYPES).toEqual(["tickets", "order_links", "rejection", "proof_notice", "alert_notice"]);
    expect(isEmailType("tickets")).toBe(true);
    expect(isEmailType("alert_notice")).toBe(true);
    expect(isEmailType("bounced")).toBe(false);
    expect(isEmailType(1)).toBe(false);
  });

  it("know the three statuses a send can end in", () => {
    expect(EMAIL_STATUSES).toEqual(["sent", "failed", "skipped"]);
    expect(isEmailStatus("skipped")).toBe(true);
    expect(isEmailStatus("pending")).toBe(false);
    expect(isEmailStatus(null)).toBe(false);
  });

  it("the resend cooldown is ten minutes", () => {
    expect(ORDER_LINKS_COOLDOWN_MS).toBe(600_000);
  });
});

describe("readEmailLogRows", () => {
  it("reads whole rows, keeping the query's order", () => {
    const rows = readEmailLogRows([row({ id: ID2, type: "rejection", status: "failed", provider_id: null, error: "resend_refused" }), row()]);
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(2);
    expect(rows?.[0]?.type).toBe("rejection");
    expect(rows?.[0]?.status).toBe("failed");
    expect(rows?.[0]?.providerId).toBeNull();
    expect(rows?.[0]?.error).toBe("resend_refused");
    expect(rows?.[1]?.providerId).toBe("re_abc123");
  });

  it("an empty list is an empty answer, not a failure (no e-mail yet is normal)", () => {
    expect(readEmailLogRows([])).toEqual([]);
  });

  it("is all-or-nothing: one unreadable row refuses the whole list", () => {
    expect(readEmailLogRows([row(), row({ id: "not-a-uuid" })])).toBeNull();
    expect(readEmailLogRows([row(), row({ type: "newsletter" })])).toBeNull();
    expect(readEmailLogRows([row(), row({ status: "queued" })])).toBeNull();
    expect(readEmailLogRows([row(), row({ provider_id: "" })])).toBeNull();
    expect(readEmailLogRows([row(), row({ error: 42 })])).toBeNull();
    expect(readEmailLogRows([row(), row({ created_at: "" })])).toBeNull();
    expect(readEmailLogRows("nope")).toBeNull();
    expect(readEmailLogRows(null)).toBeNull();
  });

  it("a long provider id or error text is a row nobody can act on", () => {
    expect(readEmailLogRows([row({ provider_id: "x".repeat(201) })])).toBeNull();
    expect(readEmailLogRows([row({ error: "x".repeat(501) })])).toBeNull();
    expect(readEmailLogRows([row({ provider_id: "x".repeat(200), error: "y".repeat(500) })])).not.toBeNull();
  });
});
