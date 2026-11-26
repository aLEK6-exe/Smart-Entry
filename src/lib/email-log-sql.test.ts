// Keeps the e-mail senders and the database from drifting apart (step 2.7; grown by 3.6 Part 1).
//
// email-log.ts repeats three things the database decides: the types this product sends, the
// statuses a synchronous send ends in, and the shape the queue's reader vouches for (provider id
// 1..200, error 1..500 — never the buyer's address). This reads the log_email migrations as plain
// text and checks them against the helpers. The door was RE-CREATED by 3.6 (20261204120000, the
// 'alert_notice' word), so the checks that pin the door's own body read the RE-CREATION (the
// live door), while the table's append-only triggers and list_organizer_emails still live only in
// the original (applied doors are never edited, the new ones re-create what they grow). It runs
// no SQL: what the function and the policies do is covered by supabase/tests/database (npm run
// db:test, log_email.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { EMAIL_STATUSES, EMAIL_TYPES } from "./email-log";

const LOG_EMAIL_MIGRATION = "supabase/migrations/20261123120000_log_email.sql";
const LOG_EMAIL_RECREATION = "supabase/migrations/20261204120000_scan_report.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("log_email and email-log.ts", () => {
  const original = read(LOG_EMAIL_MIGRATION);
  const recreated = read(LOG_EMAIL_RECREATION);
  // The re-creation's own section (the file also carries 3.6's other doors).
  const door = flat(recreated.slice(recreated.indexOf("create or replace function public.log_email")));

  const raised: [string, string][] = [
    ["type_invalid", "22023"],
    ["status_invalid", "22023"],
    ["provider_id_invalid", "22023"],
    ["error_invalid", "22023"],
    ["event_mismatch", "22023"],
    ["order_not_found", "P0002"],
    ["event_not_found", "P0002"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s in the live door (the 3.6 re-creation)", (message, code) => {
    expect(door).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("the live door raises no message this list does not know", () => {
    const found = new Set(
      [...door.matchAll(/raise exception '([^']+)' using errcode/g)].map((match) => match[1] ?? ""),
    );
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  it("accepts exactly the types the enum knows, and nothing else", () => {
    const types = EMAIL_TYPES.map((type) => `'${type}'`).join(", ");
    expect(door).toContain(`p_type not in (${types})`);
  });

  it("accepts exactly the three statuses the enum knows — the webhook's words are not here yet", () => {
    // The header comments mention the future webhook; the executable body must not.
    const statuses = EMAIL_STATUSES.map((status) => `'${status}'`).join(", ");
    expect(door).toContain(`p_status not in (${statuses})`);
    expect(door).not.toContain("'bounced'");
    expect(door).not.toContain("'complained'");
  });

  it("the reader's limits are the function's limits: provider 200, error 500", () => {
    expect(door).toContain("length(btrim(p_provider_id)) not between 1 and 200");
    expect(door).toContain("length(btrim(p_error)) not between 1 and 500");
  });

  it("the log is append-only, the same two triggers the audit log has (the original's own)", () => {
    const triggers = flat(original.slice(original.indexOf("create trigger")));
    expect(triggers).toContain(
      "create trigger email_log_no_change before update or delete on public.email_log for each row execute function private.forbid_change();",
    );
    expect(triggers).toContain(
      "create trigger email_log_no_truncate before truncate on public.email_log for each statement execute function private.forbid_change();",
    );
  });

  it("service_role is the only caller of both doors (the secret-key client is the only door)", () => {
    expect(door).toContain(
      "revoke execute on function public.log_email(uuid, uuid, text, text, text, text) from public, anon, authenticated; grant execute on function public.log_email(uuid, uuid, text, text, text, text) to service_role;",
    );
    expect(flat(original)).toContain(
      "revoke execute on function public.list_organizer_emails(uuid) from public, anon, authenticated; grant execute on function public.list_organizer_emails(uuid) to service_role;",
    );
  });

  it("the recovery claim uses the same ten minutes as ORDER_LINKS_COOLDOWN_MS, and five attempts", () => {
    const recovery = flat(read("supabase/migrations/20261217120000_order_link_recovery.sql"));
    expect(recovery).toContain("interval '10 minutes'");
    expect(recovery).toContain("v_count <= 5");
    expect(recovery).toContain("cardinality(p_orders) > 10");
  });

  it("the organizer address list reads owners and managers only, active only, at most ten", () => {
    const list = flat(original);
    expect(list).toContain("m.active");
    expect(list).toContain("m.role in ('owner', 'manager')");
    expect(list).toContain("limit 10");
  });
});
