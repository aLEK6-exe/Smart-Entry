// Keeps the app and the hold-expiry job from drifting apart (step 2.8 Part 1).
//
// The job's scan set — (pending_payment, proof_submitted, rejected) with expires_at elapsed — is
// a vocabulary the database owns and three things must agree on: the orders_expiry_idx predicate
// (the cheap every-minute scan), the function's WHERE (the flip itself), and the pg_cron
// schedule that fires it. This reads the migration as plain text and pins them, the way
// email-log-sql.test.ts pins log_email and ticket-view-sql.test.ts pins the ticket page's keys.
// It runs no SQL: what the flip does is npm run db:test's business (hold_expiry.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATION = "supabase/migrations/20261125120000_hold_expiry.sql";

const read = (file: string): string =>
  readFileSync(resolve(process.cwd(), file), "utf8").replace(/\s+/g, " ");

describe("the hold-expiry job's migration", () => {
  const sql = read(MIGRATION);

  it("the index and the function scan the same three holding statuses", () => {
    // Written twice on purpose (index predicate, function WHERE); a change to one that misses
    // the other is the drift this pinner exists to catch.
    const scanSets = sql.match(/status in \('pending_payment', 'proof_submitted', 'rejected'\)/g) ?? [];
    expect(scanSets.length).toBe(2);
  });

  it("the flip is the set-based update, not a row loop", () => {
    expect(sql).toContain("update public.orders");
    expect(sql).toContain("set status = 'expired'");
    expect(sql).toContain("expires_at <= now()");
    expect(sql).not.toContain("for update");
    expect(sql).not.toContain("for no key update");
  });

  it("service_role is the only caller the app side can be", () => {
    expect(sql).toContain(
      "revoke execute on function public.expire_order_holds() from public, anon, authenticated",
    );
    expect(sql).toContain("grant execute on function public.expire_order_holds() to service_role");
  });

  it("the schedule is pg_cron, every minute, under its fixed name", () => {
    expect(sql).toContain("cron.schedule");
    expect(sql).toContain("'smartentry-expire-order-holds'");
    expect(sql).toContain("'* * * * *'");
    expect(sql).toContain("create extension if not exists pg_cron");
  });

  it("writes no audit entry and no e-mail row of its own", () => {
    expect(sql).not.toContain("audit_log");
    expect(sql).not.toContain("email_log");
  });
});
