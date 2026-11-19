// Keeps the app and the open-order limits from drifting apart (step 2.9 Part 3).
//
// ORD-13's limits are a vocabulary the database owns and two sides must agree on: the three
// constants in the migration's core (what create_order actually enforces) and the three in
// constants.ts (what the buyer's friendly words will quote, Part 5). This reads the migration
// as plain text and pins both, the way order-holds-sql.test.ts pins the expiry job. It runs
// no SQL: what the limits do is npm run db:test's business (open_order_limits.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  OPEN_ORDERS_EMAIL_LIMIT,
  OPEN_ORDERS_IP_LIMIT,
  OPEN_ORDERS_PHONE_LIMIT,
} from "./constants";

const MIGRATION = "supabase/migrations/20261129120000_open_order_limits.sql";

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), "utf8").replace(/\s+/g, " ");

describe("the open-order limits' migration", () => {
  const sql = read(MIGRATION);

  it("the database's constants are the app's constants, number for number", () => {
    expect(sql).toContain(`c_open_orders_email_limit constant int := ${OPEN_ORDERS_EMAIL_LIMIT}`);
    expect(sql).toContain(`c_open_orders_phone_limit constant int := ${OPEN_ORDERS_PHONE_LIMIT}`);
    expect(sql).toContain(`c_open_orders_ip_limit constant int := ${OPEN_ORDERS_IP_LIMIT}`);
  });

  it("the three refusals exist, each its own word, all 22023", () => {
    expect(sql).toContain("'open_orders_email_limit' using errcode = '22023'");
    expect(sql).toContain("'open_orders_phone_limit' using errcode = '22023'");
    expect(sql).toContain("'open_orders_ip_limit' using errcode = '22023'");
  });

  it("the counts and the index scan the same two open statuses", () => {
    // Four written on purpose: the index predicate and the three counts. A change to one that
    // misses the others is the drift this pinner exists to catch.
    const openSets =
      sql.match(/status in \('pending_payment', 'proof_submitted'\)/g) ?? [];
    expect(openSets.length).toBe(4);
  });

  it("the phone count compares DIGITS, the decoration-insensitive form create_order validates", () => {
    expect(sql).toContain(
      "regexp_replace(translate(o.buyer_phone, ' ()-', ''), '^\\+', '') = v_phone_digits",
    );
  });

  it("an unparseable address is no address: not given, never a crash", () => {
    expect(sql).toContain("exception when invalid_text_representation");
  });

  it("one core, two doors: the buyer door enforces, the comp/cash door does not", () => {
    // The lookbehind skips the core's own definition and its revoke (both read
    // "function private.create_order_core("), leaving only invocation sites.
    const coreCalls = sql.match(/(?<!function )private\.create_order_core\(/g) ?? [];
    expect(coreCalls.length).toBe(2);
    expect(sql).toContain("p_buyer_ip, true");
    expect(sql).toContain("null, false");
  });

  it("the old six-argument create_order is dropped, not overloaded — one door", () => {
    expect(sql).toContain(
      "drop function public.create_order(uuid, text, text, text, text, jsonb);",
    );
  });

  it("the buyer door stays the secret client's alone", () => {
    expect(sql).toContain(
      "revoke execute on function public.create_order(uuid, text, text, text, text, jsonb, text) from public, anon, authenticated",
    );
    expect(sql).toContain(
      "grant execute on function public.create_order(uuid, text, text, text, text, jsonb, text) to service_role",
    );
  });

  it("the core is unreachable by any browser role", () => {
    expect(sql).toContain(
      "revoke execute on function private.create_order_core(uuid, text, text, text, text, jsonb, text, boolean) from public, anon, authenticated",
    );
  });
});
