// Keeps the audit view's app side and the database from drifting apart (step 2.9 Part 6).
//
// audit-log.ts repeats three things the door decides: the page size (50 — the "cargar más" rule
// depends on it), the metadata's shape (KEYS ONLY, sorted — never values), and the row's shape
// the reader vouches for. This reads the list_audit_log migration as plain text and checks them
// against the helpers. It runs no SQL: what the function and the policies do is covered by
// supabase/tests/database (npm run db:test, list_audit_log.test.sql).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import { AUDIT_PAGE_SIZE } from "./audit-log";

const LIST_AUDIT_LOG_MIGRATION = "supabase/migrations/20261130120000_list_audit_log.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("list_audit_log and audit-log.ts", () => {
  const sql = read(LIST_AUDIT_LOG_MIGRATION);

  const raised: [string, string][] = [
    ["not authenticated", "28000"],
    ["not allowed", "42501"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set([...sql.matchAll(/raise exception '([^']+)' using errcode/g)].map((match) => match[1] ?? ""));
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  it("gates by the audit read policy's own set: platform admin or ORG-level owner/manager", () => {
    expect(flat(sql)).toContain(
      "private.is_platform_admin() or private.has_org_role(v_org, array['owner','manager'])",
    );
  });

  it("the page size is the door's own LIMIT, both sides of it", () => {
    expect(AUDIT_PAGE_SIZE).toBe(50);
    expect(flat(sql)).toContain("limit 50");
  });

  it("pages by the id cursor, newest first, so the cursor is exact", () => {
    expect(flat(sql)).toContain("p_before is null or a.id < p_before");
    expect(flat(sql)).toContain("order by a.id desc");
    // The cursor's index: one page is one indexed scan.
    expect(flat(sql)).toContain("create index audit_log_event_cursor_idx on public.audit_log (event_id, id desc)");
  });

  it("joins the actor's e-mail at read time (the browser cannot read auth.users)", () => {
    expect(flat(sql)).toContain("left join auth.users u on u.id = a.actor_id");
  });

  it("hands out the metadata's KEYS only, sorted — never its values", () => {
    // The one mention of a.metadata in the body is jsonb_object_keys; the return column is the
    // key list, and the raw jsonb never leaves the door.
    expect(flat(sql)).toContain("audit_metadata_keys text[]");
    expect(flat(sql)).toContain("array(select k from jsonb_object_keys(a.metadata) k order by k)");
    expect(flat(sql)).not.toContain("audit_metadata jsonb");
  });

  it("grants to authenticated only, like every organizer door", () => {
    expect(flat(sql)).toContain(
      "revoke execute on function public.list_audit_log(uuid, bigint) from public, anon",
    );
    expect(flat(sql)).toContain("grant execute on function public.list_audit_log(uuid, bigint) to authenticated");
  });
});
