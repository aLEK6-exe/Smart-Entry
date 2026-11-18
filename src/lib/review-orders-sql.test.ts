// Keeps the review helpers and the database from drifting apart (step 2.5).
//
// review.ts repeats four things the database decides: which statuses are reviewable, the rejection
// reason's rules, what approve_order/reject_order raise, and the {id, status} shape they return.
// This reads the migration as plain text and checks it against the helpers. It runs no SQL: what
// the functions actually do is covered by supabase/tests/database (npm run db:test,
// review_orders.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { mapReviewError, REJECT_REASON_MAX, REVIEWABLE_STATUSES } from "./review";

const REVIEW_MIGRATION = "supabase/migrations/20261119120000_review_orders.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("review_orders and review.ts", () => {
  const sql = read(REVIEW_MIGRATION);

  const raised: [string, string][] = [
    ["not authenticated", "28000"],
    ["not allowed", "42501"],
    ["order_not_found", "P0002"],
    ["order_not_reviewable", "P0001"],
    ["hold_expired", "P0001"],
    ["reason_invalid", "22023"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set([...sql.matchAll(/raise exception '([^']+)'/g)].map((match) => match[1] ?? ""));
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  const friendly: [string, string][] = [
    ["not authenticated", "not_allowed"],
    ["not allowed", "not_allowed"],
    ["order_not_found", "order_not_found"],
    ["order_not_reviewable", "not_reviewable"],
    ["hold_expired", "not_reviewable"],
    ["reason_invalid", "reason_invalid"],
  ];

  it.each(friendly)("mapReviewError turns %s into the organizer's message", (message, key) => {
    expect(mapReviewError({ message })).toBe(key);
  });

  it("checks exactly the statuses REVIEWABLE_STATUSES names", () => {
    for (const status of REVIEWABLE_STATUSES) {
      expect(sql).toContain(`v_status <> '${status}'`);
    }
    expect(sql.match(/v_status <> 'proof_submitted'/g)).toHaveLength(2); // once per function
  });

  it("counts the reason in characters the way cleanRejectReason counts them", () => {
    expect(sql).toContain(`length(v_reason) > ${REJECT_REASON_MAX}`);
  });

  it("cleans the reason with the database's own twin of cleanMultiLine", () => {
    expect(sql).toContain("create function private.clean_multi_line");
    // ...and stores the CLEANED text, never what the action sent.
    expect(sql).toContain("v_reason := private.clean_multi_line(p_reason)");
    expect(sql).toContain("reject_reason = v_reason");
  });

  it("approve clears a stale reason and records who reviewed", () => {
    expect(sql).toContain("set status = 'approved', reject_reason = null, reviewed_by = v_user, reviewed_at = now()");
  });

  it("grants the two functions to the signed-in organizer and nobody else", () => {
    expect(sql).toContain("revoke execute on function public.approve_order(uuid) from public, anon;");
    expect(sql).toContain("grant execute on function public.approve_order(uuid) to authenticated;");
    expect(sql).toContain("revoke execute on function public.reject_order(uuid, text) from public, anon;");
    expect(sql).toContain("grant execute on function public.reject_order(uuid, text) to authenticated;");
  });
});
