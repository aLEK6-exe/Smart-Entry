// Keeps the three lifecycle functions and the app's helpers from drifting apart (step 1.10, Part 2.1).
//
// The header of event-lifecycle.ts lists every message the functions are meant to raise, in order, with the
// SQLSTATE of each. This reads that list, the migration and the pgTAP file as plain text and checks:
//   * every listed message is raised in the migration with the SQLSTATE the header names, the migration raises
//     nothing the header does not list, and the first problem is reported in the same order;
//   * the move table: every line `select is(private.event_move_outcome('from', 'to'), 'outcome', ...)` of
//     event_lifecycle.test.sql says what checkEventMove says;
//   * the three public functions are exactly the ones LIFECYCLE_FUNCTIONS names, each taking only p_event,
//     each executable by `authenticated` only, and status, slug and currency lose their direct UPDATE grant;
//   * the plan of the pgTAP file equals the number of its assertions.
// It runs no SQL: what the functions do is covered by supabase/tests/database/event_lifecycle.test.sql
// (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  LIFECYCLE_FUNCTIONS,
  LIFECYCLE_MOVES,
  MOVE_TARGET,
  checkEventMove,
  type EventStatus,
} from "./event-lifecycle";

const MIGRATION = "supabase/migrations/20261114130000_event_lifecycle.sql";
const PGTAP = "supabase/tests/database/event_lifecycle.test.sql";
const HEADER_LIST_AFTER = "being the one reported:";
const HEADER_LIST_UNTIL = "// not allowed also answers an unknown event";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

type Listed = { message: string; code: string };

// "not authenticated [28000] · not allowed [42501]" and "a, b [55000]" both become one entry per message.
function listedInHeader(): Listed[] {
  const lines = read("src/lib/event-lifecycle.ts").split("\n");
  const start = lines.findIndex((line) => line.includes(HEADER_LIST_AFTER));
  const end = lines.findIndex((line) => line.startsWith(HEADER_LIST_UNTIL));
  if (start < 0 || end <= start) {
    throw new Error("the list of messages in the event-lifecycle.ts header was not found: has its wording changed?");
  }
  const text = lines
    .slice(start + 1, end)
    .map((line) => line.replace(/^\/\/\s*/, ""))
    .join(" ");
  const listed: Listed[] = [];
  for (const group of text.matchAll(/([^[\]]+)\[([0-9A-Z]{5})\]/g)) {
    const names = (group[1] ?? "").split(/[,·]/).map((name) => name.trim()).filter((name) => name !== "");
    for (const message of names) {
      listed.push({ message, code: group[2] ?? "" });
    }
  }
  return listed;
}

describe("the lifecycle functions and the event-lifecycle.ts header", () => {
  const listed = listedInHeader();
  const sql = read(MIGRATION);

  it("reads the whole list from the header (six messages)", () => {
    expect(listed.map((item) => item.message)).toEqual([
      "not authenticated",
      "not allowed",
      "event_locked",
      "transition_invalid",
      "ends_in_past",
      "event_not_found",
    ]);
  });

  it.each(listed)("the migration raises $message with SQLSTATE $code", ({ message, code }) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("the migration raises no message the header does not list", () => {
    const raised = new Set([...sql.matchAll(/raise exception '([^']+)'/g)].map((found) => found[1] ?? ""));
    const known = new Set(listed.map((item) => item.message));
    expect([...raised].filter((message) => !known.has(message))).toEqual([]);
  });

  it("the migration checks in the order the header lists", () => {
    const firstSeen: string[] = [];
    for (const found of sql.matchAll(/raise exception '([^']+)'/g)) {
      const message = found[1] ?? "";
      if (!firstSeen.includes(message)) firstSeen.push(message);
    }
    expect(firstSeen).toEqual(listed.map((item) => item.message));
  });
});

describe("the move table in the pgTAP file and checkEventMove", () => {
  const pgtap = read(PGTAP);
  const lines = [...pgtap.matchAll(/^select is\(private\.event_move_outcome\('([a-z_]+)', '([a-z_]+)'\), '([a-z_]+)'/gm)];

  it("has one line for each of the 5 statuses and the 3 targets of the moves (15 lines)", () => {
    const seen = lines.map((found) => `${found[1]}>${found[2]}`);
    for (const from of ["draft", "published", "sales_closed", "ended", "cancelled"]) {
      for (const to of Object.values(MOVE_TARGET)) expect(seen).toContain(`${from}>${to}`);
    }
  });

  it("says for each (from, to) what checkEventMove says for the move that leads to `to`", () => {
    const move = Object.fromEntries(LIFECYCLE_MOVES.map((name) => [MOVE_TARGET[name], name])) as Record<string, (typeof LIFECYCLE_MOVES)[number]>;
    let compared = 0;
    for (const found of lines) {
      const from = found[1] ?? "";
      const to = found[2] ?? "";
      const outcome = found[3] ?? "";
      const name = move[to];
      if (name === undefined) continue; // the pure table also answers for draft and ended targets: not a move of the app
      expect(checkEventMove(from as EventStatus, name), `${from} > ${to}`).toBe(outcome);
      compared++;
    }
    expect(compared).toBe(15);
  });
});

describe("the migration's functions and grants", () => {
  const sql = read(MIGRATION);

  it.each(LIFECYCLE_MOVES.map((move) => ({ move, fn: LIFECYCLE_FUNCTIONS[move], target: MOVE_TARGET[move] })))(
    "$fn(p_event uuid) moves to $target and only authenticated can execute it",
    ({ fn, target }) => {
      expect(sql).toContain(`create function public.${fn}(p_event uuid) returns void`);
      expect(sql).toContain(`select private.move_event_status(p_event, '${target}'::public.event_status)`);
      expect(sql).toContain(`revoke execute on function public.${fn}(uuid) from public, anon;`);
      expect(sql).toContain(`grant execute on function public.${fn}(uuid) to authenticated;`);
    },
  );

  it("creates no other public function", () => {
    const created = [...sql.matchAll(/^create function public\.([a-z_]+)\(/gm)].map((found) => found[1]);
    expect(created.sort()).toEqual(Object.values(LIFECYCLE_FUNCTIONS).sort());
  });

  it("the private functions cannot be executed by the browser", () => {
    expect(sql).toContain(
      "revoke execute on function private.move_event_status(uuid, public.event_status) from public, anon, authenticated;",
    );
    expect(sql).toContain(
      "revoke execute on function private.event_move_outcome(public.event_status, public.event_status) from public, anon, authenticated;",
    );
  });

  it("takes away the direct UPDATE on status, slug and currency, and nothing else", () => {
    const revokes = [...sql.matchAll(/^revoke update \(([^)]+)\)/gm)].map((found) => found[1]);
    expect(revokes).toEqual(["status, slug, currency"]);
    expect(sql).toContain("on public.events from authenticated;");
  });

  it("does not touch the DELETE grant or the three columns that stay (decision (d) and (e))", () => {
    expect(sql).not.toMatch(/^revoke delete/m);
    for (const column of ["listed_publicly", "capacity", "door_manual_admit"]) {
      expect(sql).not.toMatch(new RegExp(`^revoke update \\([^)]*${column}`, "m"));
    }
  });
});

describe("the plan of event_lifecycle.test.sql", () => {
  it("equals the number of assertions in the file", () => {
    const pgtap = read(PGTAP);
    const plan = /^select plan\((\d+)\);/m.exec(pgtap);
    const assertions = pgtap.match(/^select (throws_ok|lives_ok|is|isnt|ok)\(/gm) ?? [];
    expect(plan).not.toBeNull();
    expect(Number(plan?.[1])).toBe(assertions.length);
  });

  it("uses no fixed calendar date: every date is relative to now()", () => {
    // A fixed date would make publish_event's "ends in the past" rule fail the tests one day.
    expect(read(PGTAP)).not.toMatch(/'20\d\d-\d\d-\d\d/);
  });
});
