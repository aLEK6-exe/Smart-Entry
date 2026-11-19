// Keeps the hold doors' app side and the database from drifting apart (step 2.8, Part 3).
//
// review.ts's hold-door half repeats four things the database decides: what extend_order_hold and
// reopen_expired_order raise (mapHoldError), the shape of what they return (readHoldResult), who
// may call them (the grants), and what they write (the audit actions and the columns they leave
// alone). This reads the Part 2 migration as plain text and checks them against the helpers, the
// way review-orders-sql.test.ts pins the reviews. It runs no SQL: what the doors actually do is
// covered by supabase/tests/database (npm run db:test, hold_doors.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { mapHoldError, readHoldResult } from "./review";

const MIGRATION = "supabase/migrations/20261126120000_hold_doors.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("hold_doors and review.ts", () => {
  const sql = read(MIGRATION);

  const raised: [string, string][] = [
    ["not authenticated", "28000"],
    ["not allowed", "42501"],
    ["order_not_found", "P0002"],
    ["order_not_holding", "P0001"],
    ["hold_expired", "P0001"],
    ["order_not_expired", "P0001"],
    ["event_not_on_sale", "55000"],
    ["sold_out", "55000"],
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
    ["order_not_holding", "not_holding"],
    ["hold_expired", "hold_elapsed"],
    ["order_not_expired", "not_expired"],
    ["event_not_on_sale", "event_not_on_sale"],
    ["sold_out", "sold_out"],
  ];

  it.each(friendly)("mapHoldError turns %s into the organizer's message", (message, key) => {
    expect(mapHoldError({ message })).toBe(key);
  });

  it("maps the anonymous and permission failures the way every action does", () => {
    // An expired session arrives as anon and fails the grant with 42501: not_allowed, never
    // generic — the same rule mapReviewError follows.
    expect(mapHoldError({ code: "42501", message: "permission denied for function extend_order_hold" })).toBe(
      "not_allowed",
    );
    expect(mapHoldError({ code: "28000", message: null })).toBe("not_allowed");
    // A 22023 is nobody's plan here (the doors clean no reason and check no kid): generic.
    expect(mapHoldError({ code: "22023", message: "something else entirely" })).toBe("generic");
    expect(mapHoldError({ message: null })).toBe("generic");
  });

  it("extend checks exactly the three holding statuses, once, and reopen exactly expired", () => {
    expect(sql).toContain("if v_status not in ('pending_payment', 'proof_submitted', 'rejected') then");
    expect(sql).toContain("if v_status is distinct from 'expired' then");
    // A second spelling of either gate is the drift this pinner exists to catch.
    expect(sql.match(/not in \('pending_payment', 'proof_submitted', 'rejected'\)/g)).toHaveLength(1);
    expect(sql.match(/is distinct from 'expired'/g)).toHaveLength(1);
  });

  it("extend reads the event's current setting under the event lock and never checks stock", () => {
    expect(sql).toContain("select e.hold_minutes into v_hold_minutes");
    expect(sql).toContain("where e.id = v_event\n    for no key update");
    expect(sql).toContain("set expires_at = now() + make_interval(mins => v_hold_minutes)");
    // The no-stock-check rule, pinned as what extend's own body must NOT say: the entries never
    // left committed, so the word belongs to reopen's sold_out check alone.
    const extendBody = sql.slice(sql.indexOf("create function public.extend_order_hold"), sql.indexOf("create function public.reopen_expired_order"));
    expect(extendBody).not.toContain("ticket_type_committed");
  });

  it("reopen re-checks the create_order rules under the same lock order", () => {
    expect(sql).toContain("select o.suspended_at into v_org_suspended");
    expect(sql).toContain("or v_event_status is distinct from 'published'");
    expect(sql).toContain("or now() >= v_event_ends");
    expect(sql).toContain("- private.ticket_type_committed(v_line.ticket_type_id) then");
  });

  it("the restored status is read from the evidence and never stored", () => {
    expect(sql).toContain("pp.uploaded_at > coalesce(o.reviewed_at, '-infinity'::timestamptz)");
    // The header may SAY no column exists; what is pinned is that no DDL ever grows one.
    expect(sql).not.toMatch(/status_before_expiry\s+(uuid|text|public\.order_status)/);
    expect(sql).toContain("v_restored := 'proof_submitted'");
    expect(sql).toContain("v_restored := 'pending_payment'");
  });

  it("extend never touches a review and reopen keeps the old one", () => {
    // Extend writes the deadline and nothing else; reopen writes the status and the deadline, and
    // both leave reviewed_by/reviewed_at/reject_reason alone — pinned as the exact update lines.
    expect(sql).toContain("set expires_at = now() + make_interval(mins => v_hold_minutes)");
    expect(sql).toContain("set status = v_restored,");
    expect(sql).not.toContain("reviewed_by = v_user");
  });

  it("both doors write their audit action, and neither writes tickets nor e-mails", () => {
    expect(sql).toContain("'order.extended', 'order', p_order");
    expect(sql).toContain("'order.reopened', 'order', p_order");
    expect(sql).not.toContain("email_log");
    expect(sql).not.toContain("insert into public.tickets");
  });

  it("returns the id and the status and nothing else", () => {
    expect(sql.match(/jsonb_build_object\('id', p_order, 'status', v_\w+\)/g)).toHaveLength(2);
  });

  it("grants the doors to the signed-in organizer and nobody else", () => {
    expect(sql).toContain("revoke execute on function public.extend_order_hold(uuid) from public, anon;");
    expect(sql).toContain("grant execute on function public.extend_order_hold(uuid) to authenticated;");
    expect(sql).toContain("revoke execute on function public.reopen_expired_order(uuid) from public, anon;");
    expect(sql).toContain("grant execute on function public.reopen_expired_order(uuid) to authenticated;");
    expect(sql).not.toContain("grant execute on function public.extend_order_hold(uuid) to service_role");
    expect(sql).not.toContain("grant execute on function public.reopen_expired_order(uuid) to service_role");
  });

  it("readHoldResult reads the doors' answer with the reviews' scepticism", () => {
    expect(readHoldResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "proof_submitted" })).toEqual({
      id: "0f8fad5b-d9cb-469f-a165-70867728950e",
      status: "proof_submitted",
      ticketsIssued: null,
    });
    // The doors never send tickets_issued; a shape that carries one is drifted — refused whole.
    expect(readHoldResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "expired" })).toEqual({
      id: "0f8fad5b-d9cb-469f-a165-70867728950e",
      status: "expired",
      ticketsIssued: null,
    });
    expect(readHoldResult({ id: "not-a-uuid", status: "expired" })).toBeNull();
    expect(readHoldResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "holding" })).toBeNull();
    expect(readHoldResult(null)).toBeNull();
  });
});
