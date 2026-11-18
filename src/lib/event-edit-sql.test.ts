// Keeps the database function and the app's error map from drifting apart (step 1.9a, Part B).
//
// The header of event-edit.ts lists every message update_event is meant to raise, in order, with the
// SQLSTATE of each. This reads that list and the migration as plain text and checks three things: every
// listed message is raised in the migration with the SQLSTATE the header names, the migration raises no
// message the header does not list, and the first problem is reported in the same order. It runs no SQL:
// what the function does is covered by supabase/tests/database/events_update.test.sql (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const MIGRATION = "supabase/migrations/20261112120000_events_update.sql";
const HEADER_LIST_AFTER = "being the one reported:";
const HEADER_LIST_UNTIL = "// not allowed also answers an unknown event";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");

type Listed = { message: string; code: string };

// "not authenticated [28000] · not allowed [42501]" and "a, b, c [22023]" both become one entry per message.
function listedInHeader(): Listed[] {
  const lines = read("src/lib/event-edit.ts").split("\n");
  const start = lines.findIndex((line) => line.includes(HEADER_LIST_AFTER));
  const end = lines.findIndex((line) => line.startsWith(HEADER_LIST_UNTIL));
  if (start < 0 || end <= start) {
    throw new Error("the list of messages in the event-edit.ts header was not found: has its wording changed?");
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

describe("update_event and the event-edit.ts header", () => {
  const listed = listedInHeader();
  const sql = read(MIGRATION);

  it("reads the whole list from the header (14 messages)", () => {
    expect(listed.length).toBeGreaterThanOrEqual(14);
    expect(listed.map((item) => item.message)).toContain("not authenticated");
    expect(listed.map((item) => item.message)).toContain("event_not_found");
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
