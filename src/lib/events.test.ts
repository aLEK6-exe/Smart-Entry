import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_TIMEZONE } from "./constants";
import {
  cleanEventForm,
  cleanEventSlug,
  cleanEventTitle,
  cleanTimezone,
  EVENT_TITLE_MAX,
  EVENT_TITLE_MIN,
  eventErrorField,
  listTimeZones,
  mapEventError,
  utcToZonedLocal,
  zonedLocalToUtc,
  type EventError,
  type EventFormInput,
} from "./events";
import { SLUG_MAX, SLUG_MIN } from "./slug";

const NEW_YORK = "America/New_York";

/** A form that passes. Tests change one field at a time. */
const valid = (): EventFormInput => ({
  title: "Fiesta de Verano",
  slug: "",
  startsAt: "2026-12-24T22:00",
  endsAt: "2026-12-25T04:00",
  timezone: "America/Asuncion",
  currency: "PYG",
});

const eventsTableSql = (): string => {
  const sql = readFileSync(
    fileURLToPath(new URL("../../supabase/migrations/20261110120000_schema_v0.sql", import.meta.url)),
    "utf8",
  );
  const start = sql.indexOf("create table public.events (");
  const end = sql.indexOf(");", start);
  return sql.slice(start, end);
};

describe("limits", () => {
  it("title limits match the check on events.title in schema v0", () => {
    expect(eventsTableSql()).toContain(`length(title) between ${EVENT_TITLE_MIN} and ${EVENT_TITLE_MAX}`);
  });

  it("slug limits are never looser than the events table's own check", () => {
    const match = /length\(slug\) between (\d+) and (\d+)/.exec(eventsTableSql());
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(SLUG_MIN);
    expect(SLUG_MAX).toBeLessThanOrEqual(Number(match?.[2]));
  });

  it("an end equal to the start is refused by the table too", () => {
    expect(eventsTableSql()).toContain("check (ends_at > starts_at)");
  });
});

describe("cleanEventTitle", () => {
  it("keeps a normal title as typed, accents and case included", () => {
    expect(cleanEventTitle("Noche de Ñandú & Cía.")).toBe("Noche de Ñandú & Cía.");
  });

  it("trims and collapses runs of spaces, tabs and line breaks", () => {
    expect(cleanEventTitle("  Fiesta    de \t Verano \r\n ")).toBe("Fiesta de Verano");
    expect(cleanEventTitle("Fiesta\u0000Verano")).toBe("Fiesta Verano");
  });

  it("accepts exactly the minimum and the maximum, and refuses one outside", () => {
    expect(cleanEventTitle("ab")).toBe("ab");
    expect(cleanEventTitle("a")).toBeNull();
    expect(cleanEventTitle("a".repeat(EVENT_TITLE_MAX))).toBe("a".repeat(EVENT_TITLE_MAX));
    expect(cleanEventTitle("a".repeat(EVENT_TITLE_MAX + 1))).toBeNull();
  });

  it("measures the length AFTER cleaning and in characters, so an emoji is 1", () => {
    expect(cleanEventTitle("   a   ")).toBeNull();
    expect(cleanEventTitle("   ")).toBeNull();
    expect(cleanEventTitle("😀😀")).toBe("😀😀");
    expect(cleanEventTitle("😀")).toBeNull();
    expect(cleanEventTitle("😀".repeat(EVENT_TITLE_MAX))).toBe("😀".repeat(EVENT_TITLE_MAX));
    expect(cleanEventTitle("😀".repeat(EVENT_TITLE_MAX + 1))).toBeNull();
  });

  it("refuses values that are not text", () => {
    expect(cleanEventTitle(undefined)).toBeNull();
    expect(cleanEventTitle(null)).toBeNull();
    expect(cleanEventTitle(42)).toBeNull();
  });
});

describe("cleanEventSlug", () => {
  it("builds the address from the title when nothing was typed", () => {
    expect(cleanEventSlug("", "Fiesta de Verano")).toBe("fiesta-de-verano");
    expect(cleanEventSlug("   ", "Noche Ñandú 2026")).toBe("noche-nandu-2026");
    expect(cleanEventSlug(undefined, "Fiesta de Verano")).toBe("fiesta-de-verano");
    expect(cleanEventSlug(null, "Fiesta de Verano")).toBe("fiesta-de-verano");
  });

  it("uses what was typed, trimmed and lower-cased, and does not fall back to the title", () => {
    expect(cleanEventSlug("  Fiesta-VERANO ", "Otra cosa")).toBe("fiesta-verano");
    expect(cleanEventSlug("ab", "Fiesta de Verano")).toBeNull();
  });

  it("refuses what is not lowercase letters and digits separated by single hyphens", () => {
    for (const bad of ["fiesta verano", "fiesta_verano", "-fiesta", "fiesta-", "fiesta--verano", "ñandú", "a/b/c"]) {
      expect(cleanEventSlug(bad, "x")).toBeNull();
    }
  });

  it("accepts 3 to 60 characters and refuses 2 and 61", () => {
    expect(cleanEventSlug("abc", "x")).toBe("abc");
    expect(cleanEventSlug("a".repeat(60), "x")).toBe("a".repeat(60));
    expect(cleanEventSlug("a".repeat(61), "x")).toBeNull();
  });

  it("is null when the title has nothing to build an address from", () => {
    expect(cleanEventSlug("", "!!!")).toBeNull();
    expect(cleanEventSlug("", "¡Ab!")).toBeNull(); // "ab" is too short
  });

  it("cuts a long title's address at 60 without leaving a trailing hyphen", () => {
    const slug = cleanEventSlug("", `${"palabra ".repeat(20)}final`);
    expect(slug).not.toBeNull();
    expect(slug?.length).toBeLessThanOrEqual(60);
    expect(slug?.endsWith("-")).toBe(false);
  });
});

describe("cleanTimezone", () => {
  it("accepts real names, including the default", () => {
    expect(cleanTimezone("America/Asuncion")).toBe("America/Asuncion");
    expect(cleanTimezone(DEFAULT_TIMEZONE)).toBe(DEFAULT_TIMEZONE);
    expect(cleanTimezone("Europe/Madrid")).toBe("Europe/Madrid");
    expect(cleanTimezone("America/Argentina/Buenos_Aires")).toBe("America/Argentina/Buenos_Aires");
    expect(cleanTimezone("Etc/GMT+3")).toBe("Etc/GMT+3");
    expect(cleanTimezone("Asia/Kolkata")).toBe("Asia/Kolkata");
  });

  it("trims, and fixes the letter case", () => {
    expect(cleanTimezone("  america/asuncion ")).toBe("America/Asuncion");
    expect(cleanTimezone("AMERICA/NEW_YORK")).toBe(NEW_YORK);
  });

  it("accepts UTC in any case", () => {
    expect(cleanTimezone("UTC")).toBe("UTC");
    expect(cleanTimezone("utc")).toBe("UTC");
  });

  it("refuses offsets and abbreviations: no daylight-saving rules, and the database would not know them", () => {
    for (const bad of ["+03:00", "-03:00", "UTC+3", "GMT", "EST", "PST8PDT"]) {
      expect(cleanTimezone(bad)).toBeNull();
    }
  });

  it("refuses names that do not exist or are not shaped like one", () => {
    for (const bad of ["Mars/Phobos", "", "   ", "America/", "/Asuncion", "America/Asuncion/", "America/../Asuncion", "America Asuncion"]) {
      expect(cleanTimezone(bad)).toBeNull();
    }
  });

  it("refuses values that are not text", () => {
    expect(cleanTimezone(undefined)).toBeNull();
    expect(cleanTimezone(null)).toBeNull();
    expect(cleanTimezone(3)).toBeNull();
  });
});

describe("listTimeZones", () => {
  it("is sorted and has no repeats", () => {
    const zones = listTimeZones();
    expect(zones).toEqual([...new Set(zones)].sort());
  });

  it("always has the default timezone", () => {
    expect(listTimeZones()).toContain(DEFAULT_TIMEZONE);
  });

  it("only lists names the form cleaner accepts as they are", () => {
    for (const zone of listTimeZones()) expect(cleanTimezone(zone)).toBe(zone);
  });
});

describe("zonedLocalToUtc", () => {
  it("reads a wall-clock time in the timezone it was meant in", () => {
    expect(zonedLocalToUtc("2026-07-15T20:00", "UTC")).toEqual({ ok: true, iso: "2026-07-15T20:00:00.000Z" });
    expect(zonedLocalToUtc("2026-12-24T22:00", "America/Asuncion")).toEqual({
      ok: true,
      iso: "2026-12-25T01:00:00.000Z",
    }); // UTC-3 in December whatever the year's rules
  });

  it("follows daylight saving: the same clock time is a different instant in summer and winter", () => {
    expect(zonedLocalToUtc("2026-07-15T20:00", NEW_YORK)).toEqual({ ok: true, iso: "2026-07-16T00:00:00.000Z" });
    expect(zonedLocalToUtc("2026-01-15T20:00", NEW_YORK)).toEqual({ ok: true, iso: "2026-01-16T01:00:00.000Z" });
    expect(zonedLocalToUtc("2026-07-15T20:00", "Pacific/Auckland")).toEqual({ ok: true, iso: "2026-07-15T08:00:00.000Z" });
    expect(zonedLocalToUtc("2026-01-15T20:00", "Pacific/Auckland")).toEqual({ ok: true, iso: "2026-01-15T07:00:00.000Z" });
  });

  it("handles offsets that are not whole hours", () => {
    expect(zonedLocalToUtc("2026-07-15T20:00", "Asia/Kolkata")).toEqual({ ok: true, iso: "2026-07-15T14:30:00.000Z" });
    expect(zonedLocalToUtc("2026-07-15T20:00", "Asia/Kathmandu")).toEqual({ ok: true, iso: "2026-07-15T14:15:00.000Z" });
  });

  it("refuses a time that does not exist: the clocks jump from 02:00 to 03:00", () => {
    expect(zonedLocalToUtc("2026-03-08T01:59", NEW_YORK)).toEqual({ ok: true, iso: "2026-03-08T06:59:00.000Z" });
    expect(zonedLocalToUtc("2026-03-08T02:00", NEW_YORK)).toEqual({ ok: false, reason: "gap" });
    expect(zonedLocalToUtc("2026-03-08T02:30", NEW_YORK)).toEqual({ ok: false, reason: "gap" });
    expect(zonedLocalToUtc("2026-03-08T02:59", NEW_YORK)).toEqual({ ok: false, reason: "gap" });
    expect(zonedLocalToUtc("2026-03-08T03:00", NEW_YORK)).toEqual({ ok: true, iso: "2026-03-08T07:00:00.000Z" });
  });

  it("takes the FIRST instant of a time that happens twice: the clocks go from 02:00 back to 01:00", () => {
    expect(zonedLocalToUtc("2026-11-01T00:59", NEW_YORK)).toEqual({ ok: true, iso: "2026-11-01T04:59:00.000Z" });
    expect(zonedLocalToUtc("2026-11-01T01:00", NEW_YORK)).toEqual({ ok: true, iso: "2026-11-01T05:00:00.000Z" });
    expect(zonedLocalToUtc("2026-11-01T01:30", NEW_YORK)).toEqual({ ok: true, iso: "2026-11-01T05:30:00.000Z" });
    expect(zonedLocalToUtc("2026-11-01T01:59", NEW_YORK)).toEqual({ ok: true, iso: "2026-11-01T05:59:00.000Z" });
    expect(zonedLocalToUtc("2026-11-01T02:00", NEW_YORK)).toEqual({ ok: true, iso: "2026-11-01T07:00:00.000Z" });
  });

  it("never reports a gap in a zone with no daylight saving", () => {
    expect(zonedLocalToUtc("2026-03-08T02:30", "UTC")).toEqual({ ok: true, iso: "2026-03-08T02:30:00.000Z" });
    expect(zonedLocalToUtc("2026-03-08T02:30", "Asia/Kolkata").ok).toBe(true);
  });

  it("accepts seconds, a surrounding space and a leap day", () => {
    expect(zonedLocalToUtc("2026-07-15T20:00:30", "UTC")).toEqual({ ok: true, iso: "2026-07-15T20:00:30.000Z" });
    expect(zonedLocalToUtc(" 2026-07-15T20:00 ", "UTC").ok).toBe(true);
    expect(zonedLocalToUtc("2028-02-29T12:00", "UTC")).toEqual({ ok: true, iso: "2028-02-29T12:00:00.000Z" });
  });

  it("refuses what the form cannot have sent, or a date that does not exist", () => {
    const bad: unknown[] = [
      "",
      "2026-07-15",
      "20:00",
      "2026-07-15 20:00", // a space instead of the T
      "2026-07-15T24:00",
      "2026-07-15T20:60",
      "2026-07-15T20:00:60",
      "2026-02-30T10:00",
      "2027-02-29T10:00",
      "2026-04-31T10:00",
      "2026-13-01T10:00",
      "2026-00-10T10:00",
      "2026-07-00T10:00",
      "2026-07-15T20:00Z",
      "2026-07-15T20:00+03:00",
      undefined,
      null,
      20260715,
    ];
    for (const value of bad) {
      expect(zonedLocalToUtc(value, "UTC")).toEqual({ ok: false, reason: "format" });
    }
  });

  it("keeps the years to 2000-2100, which catches a five-digit typo", () => {
    expect(zonedLocalToUtc("1999-12-31T23:59", "UTC")).toEqual({ ok: false, reason: "format" });
    expect(zonedLocalToUtc("2000-01-01T00:00", "UTC")).toEqual({ ok: true, iso: "2000-01-01T00:00:00.000Z" });
    expect(zonedLocalToUtc("2100-12-31T23:59", "UTC").ok).toBe(true);
    expect(zonedLocalToUtc("2101-01-01T00:00", "UTC")).toEqual({ ok: false, reason: "format" });
    expect(zonedLocalToUtc("20266-07-15T20:00", "UTC")).toEqual({ ok: false, reason: "format" });
  });

  it("says so when the timezone is unknown, after checking the format first", () => {
    expect(zonedLocalToUtc("2026-07-15T20:00", "Mars/Phobos")).toEqual({ ok: false, reason: "timezone" });
    expect(zonedLocalToUtc("nonsense", "Mars/Phobos")).toEqual({ ok: false, reason: "format" });
  });
});

describe("utcToZonedLocal", () => {
  it("gives the value a datetime-local input wants, as that timezone's clocks read", () => {
    expect(utcToZonedLocal("2026-07-16T00:00:00.000Z", NEW_YORK)).toBe("2026-07-15T20:00");
    expect(utcToZonedLocal("2026-12-25T01:00:00Z", "America/Asuncion")).toBe("2026-12-24T22:00");
    expect(utcToZonedLocal("2026-07-15T14:30:00+00:00", "Asia/Kolkata")).toBe("2026-07-15T20:00");
  });

  it("shows midnight as 00:00, never 24:00", () => {
    expect(utcToZonedLocal("2026-07-15T00:00:00Z", "UTC")).toBe("2026-07-15T00:00");
    expect(utcToZonedLocal("2026-12-25T03:00:00Z", "America/Asuncion")).toBe("2026-12-25T00:00");
  });

  it("adds seconds only when they are not zero", () => {
    expect(utcToZonedLocal("2026-07-15T20:00:30Z", "UTC")).toBe("2026-07-15T20:00:30");
  });

  it("is null for an unreadable instant or an unknown timezone", () => {
    expect(utcToZonedLocal("not a date", "UTC")).toBeNull();
    expect(utcToZonedLocal("", "UTC")).toBeNull();
    expect(utcToZonedLocal("2026-07-15T20:00:00Z", "Mars/Phobos")).toBeNull();
  });

  it("shows both instants of the repeated hour as the same clock time", () => {
    expect(utcToZonedLocal("2026-11-01T05:30:00Z", NEW_YORK)).toBe("2026-11-01T01:30"); // the first
    expect(utcToZonedLocal("2026-11-01T06:30:00Z", NEW_YORK)).toBe("2026-11-01T01:30"); // the second
  });
});

describe("local time and UTC are inverse", () => {
  const zones = ["UTC", "America/Asuncion", NEW_YORK, "Asia/Kolkata", "Asia/Kathmandu", "Pacific/Auckland", "Europe/Madrid"];

  it("round-trips a grid of times across a whole year in every zone", () => {
    let checked = 0;
    for (const zone of zones) {
      // Every 7 hours 17 minutes from the 1st of January 2026: it walks over every hour of the day,
      // every month, and both of each zone's clock changes.
      for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2027, 0, 1); ms += (7 * 60 + 17) * 60 * 1000) {
        const local = new Date(ms).toISOString().slice(0, 16); // a wall-clock reading, as the form types it
        const result = zonedLocalToUtc(local, zone);
        if (result.ok) {
          expect(utcToZonedLocal(result.iso, zone)).toBe(local);
          checked++;
        } else {
          expect(result.reason).toBe("gap");
        }
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });

  it("finds exactly the two skipped half-hours of New York's spring change, and no others", () => {
    const gaps: string[] = [];
    for (let ms = Date.UTC(2026, 2, 7); ms < Date.UTC(2026, 2, 10); ms += 30 * 60 * 1000) {
      const local = new Date(ms).toISOString().slice(0, 16);
      if (zonedLocalToUtc(local, NEW_YORK).ok === false) gaps.push(local);
    }
    expect(gaps).toEqual(["2026-03-08T02:00", "2026-03-08T02:30"]);
  });

  it("finds no gaps in New York's autumn change, and never goes backwards in time across it", () => {
    let previous = -Infinity;
    for (let ms = Date.UTC(2026, 9, 31); ms < Date.UTC(2026, 10, 3); ms += 30 * 60 * 1000) {
      const result = zonedLocalToUtc(new Date(ms).toISOString().slice(0, 16), NEW_YORK);
      expect(result.ok).toBe(true);
      if (result.ok) {
        const instant = Date.parse(result.iso);
        expect(instant).toBeGreaterThan(previous);
        previous = instant;
      }
    }
  });
});

describe("cleanEventForm", () => {
  it("cleans a good form and gives UTC instants", () => {
    expect(cleanEventForm({ ...valid(), title: "  Fiesta   de Verano ", currency: "pyg" })).toEqual({
      ok: true,
      event: {
        title: "Fiesta de Verano",
        slug: "fiesta-de-verano",
        startsAt: "2026-12-25T01:00:00.000Z",
        endsAt: "2026-12-25T07:00:00.000Z",
        timezone: "America/Asuncion",
        currency: "PYG",
      },
    });
  });

  it("keeps a typed address, and fixes the case of the timezone", () => {
    const result = cleanEventForm({ ...valid(), slug: " Verano-2026 ", timezone: "america/new_york" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.event.slug).toBe("verano-2026");
      expect(result.event.timezone).toBe(NEW_YORK);
      expect(result.event.startsAt).toBe("2026-12-25T03:00:00.000Z"); // 22:00 in winter New York is UTC-5
    }
  });

  it("falls back to the default timezone when none was sent", () => {
    for (const timezone of [undefined, null, "", "   "]) {
      const result = cleanEventForm({ ...valid(), timezone });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.event.timezone).toBe(DEFAULT_TIMEZONE);
    }
  });

  it("falls back to the organization's currency, then to the default one", () => {
    const empty = { ...valid(), currency: "" };
    const withOrg = cleanEventForm(empty, { defaultCurrency: "USD" });
    const without = cleanEventForm(empty);
    expect(withOrg.ok && withOrg.event.currency).toBe("USD");
    expect(without.ok && without.event.currency).toBe("PYG");
  });

  it("prefers a typed currency over the organization's", () => {
    const result = cleanEventForm({ ...valid(), currency: "brl" }, { defaultCurrency: "USD" });
    expect(result.ok && result.event.currency).toBe("BRL");
  });

  it("does not change the object it was given", () => {
    const input = { ...valid(), title: "  Fiesta  " };
    const copy = { ...input };
    cleanEventForm(input);
    expect(input).toEqual(copy);
  });

  it("refuses a bad title first, even when everything else is bad too", () => {
    expect(cleanEventForm({})).toEqual({ ok: false, error: "title_invalid" });
    expect(cleanEventForm({ ...valid(), title: "a", slug: "!!", startsAt: "" })).toEqual({
      ok: false,
      error: "title_invalid",
    });
  });

  it("refuses an address that is not valid", () => {
    expect(cleanEventForm({ ...valid(), slug: "no good" })).toEqual({ ok: false, error: "slug_invalid" });
    expect(cleanEventForm({ ...valid(), title: "!!!", slug: "" })).toEqual({ ok: false, error: "slug_invalid" });
    expect(cleanEventForm({ ...valid(), slug: "a".repeat(61) })).toEqual({ ok: false, error: "slug_invalid" });
  });

  it("refuses a start or an end that is empty, malformed or impossible", () => {
    for (const startsAt of [undefined, "", "tomorrow", "2026-02-30T10:00", "20266-12-24T22:00"]) {
      expect(cleanEventForm({ ...valid(), startsAt })).toEqual({ ok: false, error: "starts_invalid" });
    }
    for (const endsAt of [undefined, "", "tomorrow", "2026-02-30T10:00"]) {
      expect(cleanEventForm({ ...valid(), endsAt })).toEqual({ ok: false, error: "ends_invalid" });
    }
  });

  it("reports the start before the end, and both before the timezone", () => {
    expect(cleanEventForm({ ...valid(), startsAt: "", endsAt: "" })).toEqual({ ok: false, error: "starts_invalid" });
    expect(cleanEventForm({ ...valid(), endsAt: "", timezone: "Mars/Phobos" })).toEqual({
      ok: false,
      error: "ends_invalid",
    });
  });

  it("refuses an unknown timezone, offsets and abbreviations", () => {
    for (const timezone of ["Mars/Phobos", "+03:00", "EST", 7]) {
      expect(cleanEventForm({ ...valid(), timezone })).toEqual({ ok: false, error: "timezone_invalid" });
    }
  });

  it("refuses a start or an end inside the hour the clocks skip", () => {
    const spring = { ...valid(), timezone: NEW_YORK };
    expect(cleanEventForm({ ...spring, startsAt: "2026-03-08T02:30", endsAt: "2026-03-08T12:00" })).toEqual({
      ok: false,
      error: "starts_not_exist",
    });
    expect(cleanEventForm({ ...spring, startsAt: "2026-03-07T22:00", endsAt: "2026-03-08T02:30" })).toEqual({
      ok: false,
      error: "ends_not_exist",
    });
    // Just outside the gap on both sides is fine, and spans it correctly: 22:00 to 04:00 on the
    // clock reads 6 hours, but one of them never happens, so the real span is 5.
    const across = cleanEventForm({ ...spring, startsAt: "2026-03-07T22:00", endsAt: "2026-03-08T04:00" });
    expect(across.ok && [across.event.startsAt, across.event.endsAt]).toEqual([
      "2026-03-08T03:00:00.000Z",
      "2026-03-08T08:00:00.000Z",
    ]);
  });

  it("reads both ends of an event in the repeated hour as their first instants", () => {
    const autumn = { ...valid(), timezone: NEW_YORK };
    const result = cleanEventForm({ ...autumn, startsAt: "2026-11-01T01:30", endsAt: "2026-11-01T03:00" });
    expect(result.ok && [result.event.startsAt, result.event.endsAt]).toEqual([
      "2026-11-01T05:30:00.000Z",
      "2026-11-01T08:00:00.000Z",
    ]);
  });

  it("refuses an end that is not after the start", () => {
    expect(cleanEventForm({ ...valid(), endsAt: valid().startsAt })).toEqual({ ok: false, error: "dates_invalid" });
    expect(cleanEventForm({ ...valid(), endsAt: "2026-12-24T21:59" })).toEqual({ ok: false, error: "dates_invalid" });
    expect(cleanEventForm({ ...valid(), endsAt: "2026-12-24T22:01" }).ok).toBe(true);
  });

  it("refuses an end before the start inside the repeated hour too", () => {
    const autumn = { ...valid(), timezone: NEW_YORK };
    expect(cleanEventForm({ ...autumn, startsAt: "2026-11-01T01:45", endsAt: "2026-11-01T01:15" })).toEqual({
      ok: false,
      error: "dates_invalid",
    });
  });

  it("accepts a start in the past: only publishing (step 1.10) cares", () => {
    expect(cleanEventForm({ ...valid(), startsAt: "2020-01-01T20:00", endsAt: "2020-01-02T04:00" }).ok).toBe(true);
  });

  it("refuses a bad currency, last", () => {
    for (const currency of ["US", "USDX", "12A", "ßßß", 5]) {
      expect(cleanEventForm({ ...valid(), currency })).toEqual({ ok: false, error: "currency_invalid" });
    }
    expect(cleanEventForm({ ...valid(), currency: "" }, { defaultCurrency: "xx" })).toEqual({
      ok: false,
      error: "currency_invalid",
    });
    expect(cleanEventForm({ ...valid(), currency: "XX", endsAt: "2026-12-24T21:00" })).toEqual({
      ok: false,
      error: "dates_invalid",
    });
  });
});

describe("mapEventError", () => {
  const cases: [string, { message?: string | null; code?: string | null }, EventError][] = [
    ["title_invalid", { message: "title_invalid", code: "22023" }, "title_invalid"],
    [
      "the title check",
      { message: 'new row for relation "events" violates check constraint "events_title_check"', code: "23514" },
      "title_invalid",
    ],
    ["slug_invalid", { message: "slug_invalid", code: "22023" }, "slug_invalid"],
    [
      "the slug check",
      { message: 'new row for relation "events" violates check constraint "events_slug_check"', code: "23514" },
      "slug_invalid",
    ],
    ["slug_taken", { message: "slug_taken", code: "23505" }, "slug_taken"],
    [
      "the slug unique index",
      { message: 'duplicate key value violates unique constraint "events_slug_key"', code: "23505" },
      "slug_taken",
    ],
    ["a unique violation with no message", { code: "23505" }, "slug_taken"],
    ["timezone_invalid", { message: "timezone_invalid", code: "22023" }, "timezone_invalid"],
    ["dates_invalid", { message: "dates_invalid", code: "22023" }, "dates_invalid"],
    ["currency_invalid", { message: "currency_invalid", code: "22023" }, "currency_invalid"],
    [
      "the currency check",
      { message: 'new row for relation "events" violates check constraint "events_currency_check"', code: "23514" },
      "currency_invalid",
    ],
    ["a currency that is too long", { message: "value too long for type character(3)", code: "22001" }, "currency_invalid"],
    ["organization_not_found", { message: "organization_not_found", code: "P0002" }, "not_found"],
    ["not found by code alone", { code: "P0002" }, "not_found"],
    ["not allowed", { message: "not allowed", code: "42501" }, "not_allowed"],
    ["not authenticated", { message: "not authenticated", code: "28000" }, "not_allowed"],
    ["an expired session", { message: "permission denied for function create_event", code: "42501" }, "not_allowed"],
    ["something unknown", { message: "connection reset", code: "08006" }, "generic"],
    ["a null message", { message: null, code: null }, "generic"],
    ["nothing at all", {}, "generic"],
  ];

  for (const [name, error, expected] of cases) {
    it(`maps ${name} to ${expected}`, () => {
      expect(mapEventError(error)).toBe(expected);
    });
  }
});

describe("eventErrorField", () => {
  const fields: [EventError, string | null][] = [
    ["title_invalid", "title"],
    ["slug_invalid", "slug"],
    ["slug_taken", "slug"],
    ["starts_invalid", "starts"],
    ["starts_not_exist", "starts"],
    ["ends_invalid", "ends"],
    ["ends_not_exist", "ends"],
    ["dates_invalid", "ends"],
    ["timezone_invalid", "timezone"],
    ["currency_invalid", "currency"],
    ["not_allowed", null],
    ["not_found", null],
    ["generic", null],
  ];

  for (const [error, field] of fields) {
    it(`puts ${error} under ${field ?? "the whole form"}`, () => {
      expect(eventErrorField(error)).toBe(field);
    });
  }

  it("covers every error the form can produce", () => {
    const seen = new Set<EventError>();
    const bad: EventFormInput[] = [
      {},
      { ...valid(), slug: "no good" },
      { ...valid(), startsAt: "" },
      { ...valid(), endsAt: "" },
      { ...valid(), timezone: "Mars/Phobos" },
      { ...valid(), timezone: NEW_YORK, startsAt: "2026-03-08T02:30", endsAt: "2026-03-08T12:00" },
      { ...valid(), timezone: NEW_YORK, startsAt: "2026-03-07T22:00", endsAt: "2026-03-08T02:30" },
      { ...valid(), endsAt: "2026-12-24T21:00" },
      { ...valid(), currency: "x" },
    ];
    for (const form of bad) {
      const result = cleanEventForm(form);
      if (!result.ok) seen.add(result.error);
    }
    expect([...seen].sort()).toEqual(
      [
        "currency_invalid",
        "dates_invalid",
        "ends_invalid",
        "ends_not_exist",
        "slug_invalid",
        "starts_invalid",
        "starts_not_exist",
        "timezone_invalid",
        "title_invalid",
      ].sort(),
    );
    for (const error of seen) expect(eventErrorField(error)).not.toBeNull();
  });
});
