// Keeps the e-mail senders and the database from drifting apart (step 2.7).
//
// email-log.ts repeats three things the database decides: the four types this product sends, the
// three statuses a synchronous send ends in, and the shape the queue's reader vouches for
// (provider id 1..200, error 1..500 — never the buyer's address). This reads the log_email
// migration as plain text and checks them against the helpers. It runs no SQL: what the function
// and the policies do is covered by supabase/tests/database (npm run db:test, log_email.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { EMAIL_STATUSES, EMAIL_TYPES } from "./email-log";

const LOG_EMAIL_MIGRATION = "supabase/migrations/20261123120000_log_email.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("log_email and email-log.ts", () => {
  const sql = read(LOG_EMAIL_MIGRATION);

  const raised: [string, string][] = [
    ["type_invalid", "22023"],
    ["status_invalid", "22023"],
    ["provider_id_invalid", "22023"],
    ["error_invalid", "22023"],
    ["event_mismatch", "22023"],
    ["order_not_found", "P0002"],
    ["event_not_found", "P0002"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set([...sql.matchAll(/raise exception '([^']+)' using errcode/g)].map((match) => match[1] ?? ""));
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  it("accepts exactly the four types the enum knows, and nothing else", () => {
    const types = EMAIL_TYPES.map((type) => `'${type}'`).join(", ");
    expect(flat(sql)).toContain(`p_type not in (${types})`);
    // The trigger's message is not an errcode raise; it is the only other exception in the file.
  });

  it("accepts exactly the three statuses the enum knows — the webhook's words are not here yet", () => {
    // The header COMMENT mentions 'bounced' (the future webhook); the executable body must not.
    const body = flat(sql.slice(sql.indexOf("create trigger")));
    const statuses = EMAIL_STATUSES.map((status) => `'${status}'`).join(", ");
    expect(body).toContain(`p_status not in (${statuses})`);
    expect(body).not.toContain("'bounced'");
    expect(body).not.toContain("'complained'");
  });

  it("the reader's limits are the function's limits: provider 200, error 500", () => {
    expect(flat(sql)).toContain("length(btrim(p_provider_id)) not between 1 and 200");
    expect(flat(sql)).toContain("length(btrim(p_error)) not between 1 and 500");
  });

  it("the log is append-only, the same two triggers the audit log has", () => {
    expect(flat(sql)).toContain(
      "create trigger email_log_no_change before update or delete on public.email_log for each row execute function private.forbid_change();",
    );
    expect(flat(sql)).toContain(
      "create trigger email_log_no_truncate before truncate on public.email_log for each statement execute function private.forbid_change();",
    );
  });

  it("service_role is the only caller of both doors (the secret-key client is the only door)", () => {
    expect(flat(sql)).toContain(
      "revoke execute on function public.log_email(uuid, uuid, text, text, text, text) from public, anon, authenticated; grant execute on function public.log_email(uuid, uuid, text, text, text, text) to service_role;",
    );
    expect(flat(sql)).toContain(
      "revoke execute on function public.list_organizer_emails(uuid) from public, anon, authenticated; grant execute on function public.list_organizer_emails(uuid) to service_role;",
    );
  });

  it("the organizer address list reads owners and managers only, active only, at most ten", () => {
    const list = flat(sql);
    expect(list).toContain("m.active");
    expect(list).toContain("m.role in ('owner', 'manager')");
    expect(list).toContain("limit 10");
  });
});
