// Keeps the void door's app side and the database from drifting apart (step 2.9, Part 4).
//
// review.ts's void half repeats four things the database decides: what void_order raises
// (mapVoidError), the optional reason's rule (cleanVoidReason), the shape of what it returns
// (readVoidResult), and who may call it (the grants). This reads the Part 2 migration as plain
// text and checks them against the helpers, the way hold-doors-sql.test.ts pins the hold doors.
// It runs no SQL: what the door actually does is covered by supabase/tests/database
// (npm run db:test, void_order.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { cleanVoidReason, mapVoidError, readVoidResult, REJECT_REASON_MAX } from "./review";

const MIGRATION = "supabase/migrations/20261128120000_void_order.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

describe("void_order and review.ts", () => {
  const sql = read(MIGRATION);

  const raised: [string, string][] = [
    ["not authenticated", "28000"],
    ["not allowed", "42501"],
    ["order_not_found", "P0002"],
    ["order_not_voidable", "P0001"],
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

  it("the reason rule: optional, cleaned, over 500 refused whole — the reject's one branch not copied", () => {
    // The migration's own shape: clean first, refuse only the too-long, never the empty.
    expect(sql).toContain("v_reason := nullif(private.clean_multi_line(p_reason), '');");
    expect(sql).toContain("if v_reason is not null and length(v_reason) > 500 then");
    // The friendly copy agrees: blank is unset, over-500 is refused, the limit is the reject's.
    expect(cleanVoidReason("  ")).toEqual({ ok: true, reason: null });
    expect(cleanVoidReason("a".repeat(500))).toEqual({ ok: true, reason: "a".repeat(500) });
    expect(cleanVoidReason("a".repeat(501))).toEqual({ ok: false });
    expect(REJECT_REASON_MAX).toBe(500);
  });

  it("the voidable gate is exactly 'approved', once, and a double press answers the same word", () => {
    expect(sql).toContain("if v_status is distinct from 'approved' then");
    expect(sql.match(/is distinct from 'approved'/g)).toHaveLength(1);
  });

  const friendly: [string, string][] = [
    ["not authenticated", "void_not_allowed"],
    ["not allowed", "void_not_allowed"],
    ["order_not_found", "order_not_found"],
    ["order_not_voidable", "order_not_voidable"],
    ["reason_invalid", "reason_too_long"],
  ];

  it.each(friendly)("mapVoidError turns %s into the organizer's message", (message, key) => {
    expect(mapVoidError({ message })).toBe(key);
  });

  it("writes the order's status, every ticket, and the audit row — and no e-mail of any kind", () => {
    expect(sql).toContain("'order.voided', 'order', p_order");
    expect(sql).not.toContain("email_log");
    // The two UPDATEs are pinned as their exact blocks: any extra column — the review's
    // reviewed_by/reject_reason, the scanner's entries_used — would change the block, and the
    // blocks are the proof the door writes nothing but the revocation (the header explains the
    // rules in prose, so a not-contains grep would only match its own comments).
    expect(sql).toContain(
      "update public.orders\n    set status = 'voided'\n    where id = p_order;",
    );
    expect(sql).toContain(
      "update public.tickets\n    set status = 'voided',\n        voided_at = now(),\n        void_reason = v_reason\n    where order_id = p_order;",
    );
  });

  it("returns the id, the status and the count, and nothing else", () => {
    expect(sql).toContain(
      "return jsonb_build_object('id', p_order, 'status', 'voided', 'tickets_voided', v_tickets);",
    );
  });

  it("grants the door to the signed-in organizer and nobody else", () => {
    expect(sql).toContain("revoke execute on function public.void_order(uuid, text) from public, anon;");
    expect(sql).toContain("grant execute on function public.void_order(uuid, text) to authenticated;");
    expect(sql).not.toContain("grant execute on function public.void_order(uuid, text) to service_role");
  });

  it("readVoidResult reads the door's answer with the reviews' scepticism", () => {
    expect(readVoidResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "voided", tickets_voided: 2 })).toEqual({
      id: "0f8fad5b-d9cb-469f-a165-70867728950e",
      status: "voided",
      ticketsVoided: 2,
    });
    expect(readVoidResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "voided", tickets_voided: null })).toBeNull();
    expect(readVoidResult({ id: "not-a-uuid", status: "voided", tickets_voided: 2 })).toBeNull();
    expect(readVoidResult({ id: "0f8fad5b-d9cb-469f-a165-70867728950e", status: "approved", tickets_voided: 2 })).toBeNull();
    expect(readVoidResult(null)).toBeNull();
  });
});
