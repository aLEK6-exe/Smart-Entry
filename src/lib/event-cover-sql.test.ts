// Keeps the cover helpers and the database from drifting apart (step 1.9c, Part 2).
//
// event-cover.ts repeats three things the database decides: the bucket's size limit and file types,
// the shape of an object name, and the messages set_event_cover raises. This reads the two
// migrations as plain text and checks them against the helpers. It runs no SQL: what the bucket
// policies and the function do is covered by supabase/tests/database (npm run db:test).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";
import {
  COVER_BUCKET,
  COVER_EXTENSION,
  COVER_KINDS,
  COVER_MAX_BYTES,
  COVER_MIME,
  coverObjectName,
  mapCoverError,
  type CoverError,
} from "./event-cover";

const BUCKET_MIGRATION = "supabase/migrations/20261113120000_event_covers.sql";
const SET_MIGRATION = "supabase/migrations/20261113130000_event_cover_set.sql";

const read = (file: string): string => readFileSync(resolve(process.cwd(), file), "utf8");
const flat = (text: string): string => text.replace(/\s+/g, " ");

describe("the event-covers bucket and event-cover.ts", () => {
  const sql = flat(read(BUCKET_MIGRATION));

  it("has the same name, size limit and file types", () => {
    const mimes = COVER_KINDS.map((kind) => `'${COVER_MIME[kind]}'`).join(", ");
    expect(sql).toContain(
      `values ('${COVER_BUCKET}', '${COVER_BUCKET}', true, ${COVER_MAX_BYTES}, array[${mimes}])`,
    );
  });

  it("is public, because the public event page and the WhatsApp preview load it without signing in", () => {
    expect(sql).toContain(`'${COVER_BUCKET}', '${COVER_BUCKET}', true,`);
  });

  it("accepts exactly the extensions the helper gives", () => {
    const extensions = COVER_KINDS.map((kind) => COVER_EXTENSION[kind]).join("|");
    expect(sql).toContain(`\\.(${extensions})$`);
  });

  it("accepts a name the helper builds (the same pattern, run in JavaScript)", () => {
    // The pattern is copied from the migration text, so a change there fails the line above first.
    const pattern = new RegExp(
      "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/" +
        "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$",
    );
    const event = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const file = "123e4567-e89b-42d3-a456-426614174000";
    for (const kind of COVER_KINDS) {
      expect(pattern.test(coverObjectName(event, kind, file))).toBe(true);
    }
  });

  it("has no UPDATE policy, so an object can never be overwritten", () => {
    expect(sql).not.toContain("for update");
  });
});

describe("set_event_cover and mapCoverError", () => {
  const sql = read(SET_MIGRATION);

  const raised: [string, string, CoverError][] = [
    ["not authenticated", "28000", "not_allowed"],
    ["not allowed", "42501", "not_allowed"],
    ["event_locked", "55000", "event_locked"],
    ["cover_invalid", "22023", "cover_invalid"],
    ["cover_missing", "22023", "cover_missing"],
    ["event_not_found", "P0002", "not_found"],
  ];

  it.each(raised)("raises %s with SQLSTATE %s", (message, code) => {
    expect(sql).toContain(`raise exception '${message}' using errcode = '${code}'`);
  });

  it("raises no message this list does not know", () => {
    const found = new Set([...sql.matchAll(/raise exception '([^']+)'/g)].map((match) => match[1] ?? ""));
    const known = new Set(raised.map(([message]) => message));
    expect([...found].filter((message) => !known.has(message))).toEqual([]);
  });

  it.each(raised)("mapCoverError turns %s [%s] into %s", (message, code, expected) => {
    expect(mapCoverError({ message, code })).toBe(expected);
  });

  it("only changes the cover of an event that can still be edited", () => {
    expect(flat(sql)).toContain("v_status not in ('draft', 'published', 'sales_closed')");
  });
});
