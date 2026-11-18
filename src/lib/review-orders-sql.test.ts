// Keeps the review helpers and the database from drifting apart (steps 2.5 and 2.6 Part 2).
//
// review.ts repeats four things the database decides: which statuses are reviewable, the rejection
// reason's rules, what approve_order/reject_order raise, and the shape of what they return. The
// functions live in TWO migrations now — 2.5 wrote them, 2.6 Part 2 replaced approve_order with the
// issuing version (and DROPPED the old one-argument signature: one door, one shape) — so this reads
// both as plain text and checks them against the helpers. It runs no SQL: what the functions
// actually do is covered by supabase/tests/database (npm run db:test, review_orders.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { mapReviewError, REJECT_REASON_MAX, REVIEWABLE_STATUSES } from "./review";

const REVIEW_MIGRATION = "supabase/migrations/20261119120000_review_orders.sql";
const ISSUE_MIGRATION = "supabase/migrations/20261121120000_approve_issues_tickets.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("review_orders, approve_issues_tickets and review.ts", () => {
  const sql = read(REVIEW_MIGRATION);
  const part2 = read(ISSUE_MIGRATION);

  const raised: [string, string][] = [
    ["not authenticated", "28000"],
    ["not allowed", "42501"],
    ["order_not_found", "P0002"],
    ["order_not_reviewable", "P0001"],
    ["hold_expired", "P0001"],
    ["reason_invalid", "22023"],
    ["kid_invalid", "22023"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql + part2).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set(
      [...`${sql}${part2}`.matchAll(/raise exception '([^']+)'/g)].map((match) => match[1] ?? ""),
    );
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
    ["kid_invalid", "generic"],
  ];

  it.each(friendly)("mapReviewError turns %s into the organizer's message", (message, key) => {
    expect(mapReviewError({ message })).toBe(key);
  });

  it("checks exactly the statuses REVIEWABLE_STATUSES names", () => {
    for (const status of REVIEWABLE_STATUSES) {
      expect(sql + part2).toContain(`v_status <> '${status}'`);
    }
    // reject_order keeps its gate in 2.5's file, and the issuing approve_order keeps its own in
    // 2.6's — once each, because a second spelling is drift.
    expect(sql.match(/v_status <> 'proof_submitted'/g)).toHaveLength(2);
    expect(part2.match(/v_status <> 'proof_submitted'/g)).toHaveLength(1);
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
    // The write is 2.5's line; the issuing replacement of 2.6 keeps it word for word.
    expect(sql).toContain("set status = 'approved', reject_reason = null, reviewed_by = v_user, reviewed_at = now()");
    expect(part2).toContain("set status = 'approved', reject_reason = null, reviewed_by = v_user, reviewed_at = now()");
  });

  it("grants the functions to the signed-in organizer and nobody else", () => {
    // reject_order is 2.5's untouched; approve_order's grant moved with its new signature.
    expect(sql).toContain("revoke execute on function public.reject_order(uuid, text) from public, anon;");
    expect(sql).toContain("grant execute on function public.reject_order(uuid, text) to authenticated;");
    expect(part2).toContain("revoke execute on function public.approve_order(uuid, smallint) from public, anon;");
    expect(part2).toContain("grant execute on function public.approve_order(uuid, smallint) to authenticated;");
  });

  it("drops the 2.5 one-argument approve_order: one door, one shape", () => {
    expect(part2).toContain("drop function public.approve_order(uuid);");
    expect(part2).toContain("create function public.approve_order(p_order uuid, p_kid smallint) returns jsonb");
  });

  it("checks the kid last of the rules, before the first write", () => {
    expect(part2).toContain("if p_kid is null or p_kid not between 1 and 255 then");
    // ...after the hold check, exactly where the reason's rule sits in reject_order.
    expect(part2.indexOf("hold_expired")).toBeGreaterThan(-1);
    expect(part2.indexOf("p_kid is null")).toBeGreaterThan(part2.indexOf("'hold_expired' using errcode"));
    expect(part2.indexOf("p_kid is null")).toBeLessThan(part2.indexOf("update public.orders"));
  });

  it("issues the tickets inside the approval, and says how many it issued", () => {
    expect(part2).toContain("insert into public.tickets (order_id, order_item_id, event_id, ticket_type_id, holder_name, entries, kid)");
    expect(part2).toContain("get diagnostics v_tickets = row_count");
    expect(part2).toContain("'tickets_issued', v_tickets");
    expect(part2).toContain("'status', 'approved', 'tickets_issued', v_tickets");
  });

  it("refuses to mint or store a signature at issuance", () => {
    // The QR is minted at RENDER from the row plus the current ring (2.7/3.2): schema v0's tickets
    // table has no token column, and the issuance's column list — pinned verbatim above — is the
    // proof it never grows one. What must NOT appear in the write is any signing of anything: the
    // only kid the issuance touches is the column it records.
    expect(part2).not.toContain("signTicket");
    expect(part2).not.toContain("sign_ticket");
  });
});
