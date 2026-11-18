// Keeps `get_public_event`, its pgTAP suite and the helpers that read it from drifting apart
// (step 1.14, Part 2).
//
// The header of public-event.ts declares the shape of the jsonb the function returns, and that shape is
// what the page reads. This reads the header, the migration and the pgTAP file as plain text and checks:
//   * the function is declared the way the header says (`security definer`, `stable`, an emptied
//     search_path, `p_ticket_type` defaulting to null), and it is revoked from PUBLIC and granted to
//     `anon` and `authenticated`, because `anon` is a member of PUBLIC and Postgres grants EXECUTE to
//     PUBLIC by default;
//   * every key the function emits is a key the header declares, and every key the header declares is
//     emitted: a field added on one side only is a page that shows nothing or a database that sends
//     something nobody reads;
//   * the plan of the pgTAP file equals the number of its assertions.
// It runs no SQL: what the function does is covered by supabase/tests/database/public_event.test.sql
// (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATION = "supabase/migrations/20261117120000_public_event.sql";
const PGTAP = "supabase/tests/database/public_event.test.sql";
const HEADER_START = '//     "event": {';
const HEADER_END = "// Only PUBLIC columns are in it";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

/**
 * The keys of every `jsonb_build_object(` in the SQL, nested ones included. Walks the text tracking
 * parentheses and skipping string literals, so a key is only read at the depth it is written at.
 */
function buildObjectKeys(sql: string): string[] {
  const keys: string[] = [];
  let at = 0;
  while ((at = sql.indexOf("jsonb_build_object(", at)) !== -1) {
    const bodyStart = at + "jsonb_build_object(".length;
    let depth = 1;
    let end = bodyStart;
    while (end < sql.length && depth > 0) {
      const char = sql[end];
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      else if (char === "'") {
        end += 1;
        while (end < sql.length && sql[end] !== "'") end += 1;
      }
      end += 1;
    }
    const body = sql.slice(bodyStart, end - 1);

    // A key is a quoted word at depth 0 followed by a comma. Nested objects are found by the outer loop.
    let inner = 0;
    for (let i = 0; i < body.length; i += 1) {
      const char = body[i];
      if (char === "(") inner += 1;
      else if (char === ")") inner -= 1;
      else if (char === "'") {
        const close = body.indexOf("'", i + 1);
        const word = body.slice(i + 1, close);
        if (inner === 0 && /^[a-z_]+$/.test(word) && body.slice(close + 1).trimStart().startsWith(",")) {
          keys.push(word);
        }
        i = close;
      }
    }
    at = bodyStart; // keep scanning inside, so a nested object's keys are found too
  }
  return keys;
}

/** The quoted keys of the shape block in the helper's header. */
function headerKeys(): string[] {
  const lines = read("src/lib/public-event.ts").split("\n");
  const start = lines.findIndex((line) => line.startsWith(HEADER_START));
  const end = lines.findIndex((line) => line.startsWith(HEADER_END));
  if (start < 0 || end <= start) {
    throw new Error("the shape block of the public-event.ts header was not found: has its wording changed?");
  }
  const block = lines.slice(start, end).join(" ");
  return [...block.matchAll(/"([a-z_]+)"/g)].map((match) => match[1] ?? "");
}

/** Every assertion of the pgTAP file: one per `select is(`, `select ok(` or `select throws_ok(`. */
function assertionCount(): number {
  return read(PGTAP)
    .split("\n")
    .filter((line) => /^select (is|ok|throws_ok|throws_like|lives_ok)\(/.test(line)).length;
}

describe("get_public_event (the spec of Part 2)", () => {
  it("is declared the way the header says", () => {
    const sql = read(MIGRATION);
    expect(sql).toContain("create function public.get_public_event(p_slug text, p_ticket_type uuid default null)");
    expect(sql).toMatch(/returns jsonb/);
    expect(sql).toMatch(/language plpgsql/);
    expect(sql).toMatch(/stable/);
    expect(sql).toMatch(/security definer/);
    expect(sql).toMatch(/set search_path = ''/);
  });

  it("is reachable by anon and authenticated, and not by PUBLIC", () => {
    const sql = read(MIGRATION);
    expect(sql).toContain("revoke execute on function public.get_public_event(text, uuid) from public;");
    expect(sql).toContain("grant execute on function public.get_public_event(text, uuid) to anon, authenticated;");
  });

  it("opens exactly the four statuses a buyer may see, and never a draft", () => {
    const sql = read(MIGRATION);
    const listed = /e\.status in \(([^)]*)\)/.exec(sql)?.[1] ?? "";
    const statuses = [...listed.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]).sort();
    expect(statuses).toEqual(["cancelled", "ended", "published", "sales_closed"]);
    expect(sql).not.toContain("'draft'");
  });

  it("hides a suspended organization, as every other access path does", () => {
    expect(read(MIGRATION)).toContain("o.suspended_at is null");
  });

  it("emits exactly the keys the header declares", () => {
    // The two wrapper keys are the payload itself, not a field of it, so they are on both sides and
    // comparing them would only check that the function returns an object.
    const declared = new Set(headerKeys());
    const emitted = new Set(buildObjectKeys(read(MIGRATION)));
    for (const wrapper of ["event", "ticket_types"]) {
      declared.delete(wrapper);
      emitted.delete(wrapper);
    }
    expect([...emitted].sort()).toEqual([...declared].sort());
  });

  it("has a pgTAP plan that matches its assertions", () => {
    const plan = Number(/select plan\((\d+)\);/.exec(read(PGTAP))?.[1] ?? "0");
    expect(plan).toBe(assertionCount());
    expect(plan).toBeGreaterThan(0);
  });
});
