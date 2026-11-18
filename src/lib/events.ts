// Pure helpers for the "new event" form (step 1.8): cleaning what the form sends, turning the
// typed start and end into real instants in the event's own timezone, and making the errors of
// the database function create_event (Part B) read friendly. No database or framework imports,
// so they are easy to unit test. create_event stays the real authority: everything here only
// cleans the values, tells the person which field to fix, and makes database errors friendly.
// If a rule here and the database ever disagree, the database wins and the person sees a
// friendly error instead of a broken save.
//
// The rules:
//   * Title: 2 to 140 characters after cleaning (same as the events.title check). One line:
//     tabs, line breaks and control characters become a space, runs of spaces collapse.
//   * Short address (slug): trimmed and lower-cased. Left empty, it is built from the title with
//     slugify. Lowercase letters and digits separated by single hyphens, 3 to 60 characters
//     (isValidSlug). The events table would allow up to 80; 60 is a choice, because the link gets
//     pasted into WhatsApp, so create_event must enforce 60 itself. It is unique across ALL
//     organizations (the public address is /e/{slug}), and row-level security hides other
//     organizations' events, so only the database can say whether one is free.
//   * Timezone: an IANA name with an area and a place ("America/Asuncion"), or UTC. The letter
//     case is fixed ("america/asuncion" becomes "America/Asuncion"). Offsets ("+03:00") and
//     abbreviations ("EST") are refused: they have no daylight-saving rules, and the database
//     would not know them. Empty means DEFAULT_TIMEZONE.
//   * Start and end: what <input type="datetime-local"> sends, "YYYY-MM-DDTHH:mm" (seconds are
//     allowed). That is a wall-clock time with no zone, meant in the event's timezone, and it is
//     turned into a UTC instant for the timestamptz columns. Daylight saving: a time that does
//     not exist (the clocks jump forward over it) is refused, and a time that happens twice
//     (the clocks go back) takes the FIRST one. The year must be 2000 to 2100: the browser lets
//     people type five digits, and 20266 is a typo, not an event. That year range is a guard in
//     the app only; the database has no such check.
//   * The end must be after the start (equal is refused, like the table's own check). A start in
//     the past is accepted on a draft: step 1.10 is what refuses to publish an event that has
//     already ended.
//   * Currency: three letters, kept as capitals. Empty means the organization's default, which
//     the caller passes in, or DEFAULT_CURRENCY when it does not.
//
// What Part B writes create_event to raise (SQLSTATE in brackets):
//   not authenticated [28000] · not allowed [42501] · organization_not_found [P0002]
//   title_invalid, slug_invalid, timezone_invalid, dates_invalid, currency_invalid [22023]
//   slug_taken [23505]
//
// What the database must check for itself, because it cannot trust this file:
//   * the title: 2 to 140 characters after trimming (length() counts characters, like charLength);
//   * the slug: ^[a-z0-9]+(-[a-z0-9]+)*$ and 3 to 60 characters. The table's own check allows 80,
//     so the 60 has to be in the function;
//   * the timezone: an exact name in pg_timezone_names. The column has no check at all, and a bad
//     name would break every date calculation later;
//   * the currency: exactly ^[A-Z]{3}$ (the column is char(3), which PADS short values, so "US"
//     becomes "US " and still passes the upper-case check). The column's own default is PYG, not
//     the organization's, so the currency is always sent;
//   * the dates: both present, and ends_at later than starts_at;
//   * the slug being free: the unique index is the real referee, and its violation is turned
//     into slug_taken.

import { DEFAULT_CURRENCY, DEFAULT_TIMEZONE } from "./constants";
import { charLength, cleanCurrency, cleanOneLine } from "./org-settings";
import { isValidSlug, slugify } from "./slug";

// ---------------------------------------------------------------------------
// Title and short address
// ---------------------------------------------------------------------------

export const EVENT_TITLE_MIN = 2;
export const EVENT_TITLE_MAX = 140;

/** The cleaned title, or null when it is too short or too long once cleaned. */
export function cleanEventTitle(raw: unknown): string | null {
  const title = cleanOneLine(raw);
  const length = charLength(title);
  return length >= EVENT_TITLE_MIN && length <= EVENT_TITLE_MAX ? title : null;
}

/**
 * The short address: what was typed (trimmed, lower-cased), or one built from the cleaned title
 * when nothing was typed. null when the result is not a valid slug (for example a title made only
 * of symbols has nothing to build one from).
 */
export function cleanEventSlug(raw: unknown, title: string): string | null {
  const typed = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const slug = typed === "" ? slugify(title) : typed;
  return isValidSlug(slug) ? slug : null;
}

// ---------------------------------------------------------------------------
// Timezones
// ---------------------------------------------------------------------------

// An area and a place ("America/Asuncion", "America/Argentina/Buenos_Aires", "Etc/GMT+3").
// A leading sign or digit is not allowed, so offsets like "+03:00" cannot get through, and a name
// without a slash ("EST", "GMT") is refused too. "UTC" alone is the one exception.
const TIMEZONE_SHAPE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/;

let knownByLowerCase: Map<string, string> | null = null;

/** The names this runtime lists, by lower-case name, so "america/asuncion" finds "America/Asuncion". */
function knownTimezones(): Map<string, string> {
  if (knownByLowerCase === null) {
    const known = new Map<string, string>();
    let names: string[] = [];
    try {
      names = Intl.supportedValuesOf("timeZone");
    } catch {
      names = []; // a runtime without the list: only UTC gets its case fixed
    }
    for (const name of names) known.set(name.toLowerCase(), name);
    known.set("utc", "UTC");
    knownByLowerCase = known;
  }
  return knownByLowerCase;
}

function isKnownToIntl(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false; // RangeError: not a timezone this runtime knows
  }
}

/**
 * The timezone as the database expects it, or null. Checked for shape, then against Intl (the
 * same tz database the browser's own list comes from), and the letter case is fixed when the name
 * is in that list. A name Intl accepts but does not list (an alias such as "Asia/Kolkata") is kept
 * as typed: if the database does not know it, create_event answers timezone_invalid.
 */
export function cleanTimezone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.toLowerCase() !== "utc" && !TIMEZONE_SHAPE.test(value)) return null;
  if (!isKnownToIntl(value)) return null;
  return knownTimezones().get(value.toLowerCase()) ?? value;
}

/**
 * Every timezone name for the create form's select: the cached list above (so Intl is not asked
 * again), sorted, with DEFAULT_TIMEZONE always present even on a runtime that lists none.
 */
export function listTimeZones(): string[] {
  const names = new Set<string>(knownTimezones().values());
  names.add(DEFAULT_TIMEZONE);
  return [...names].sort();
}

// One formatter per timezone: building one is slow, using one is cheap.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23", // midnight is 0, never 24
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

type WallClock = { year: number; month: number; day: number; hour: number; minute: number; second: number };

/** The wall-clock reading in that timezone at that instant. Throws RangeError for an unknown timezone. */
function wallClockAt(utcMs: number, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

/** How far ahead of UTC the timezone's clocks are at that instant, in milliseconds. */
function offsetMsAt(utcMs: number, timeZone: string): number {
  const wall = wallClockAt(utcMs, timeZone);
  const wallAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return wallAsUtc - Math.floor(utcMs / 1000) * 1000;
}

// ---------------------------------------------------------------------------
// Wall-clock time <-> UTC
// ---------------------------------------------------------------------------

/** Years the form accepts. A typo guard only, see the header. */
export const EVENT_YEAR_MIN = 2000;
export const EVENT_YEAR_MAX = 2100;

const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** A parsed "YYYY-MM-DDTHH:mm[:ss]", and the same reading as milliseconds if it were UTC. */
type LocalDateTime = WallClock & { asUtcMs: number };

/** Parses what datetime-local sends. null for a wrong shape, a date that does not exist, or a year out of range. */
function parseLocalDateTime(raw: unknown): LocalDateTime | null {
  if (typeof raw !== "string") return null;
  const match = LOCAL_DATE_TIME.exec(raw.trim());
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] ?? "0"),
  ];
  if (year < EVENT_YEAR_MIN || year > EVENT_YEAR_MAX) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const asUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  // Date.UTC rolls 30 February over to 2 March instead of failing, so read the date back.
  const back = new Date(asUtcMs);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day, hour, minute, second, asUtcMs };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The instant (UTC milliseconds) at which a timezone's clocks first show this wall-clock time, or
 * null when they never do (the hour skipped when the clocks jump forward).
 *
 * The offset just before and just after the time are the only two the answer can have, so each
 * gives one candidate instant, and a candidate is real only if the clocks really read that time
 * then. Two real candidates mean the time happens twice (the clocks went back): the earlier wins.
 */
function firstInstantAt(local: LocalDateTime, timeZone: string): number | null {
  const offsets = new Set([
    offsetMsAt(local.asUtcMs - DAY_MS, timeZone),
    offsetMsAt(local.asUtcMs + DAY_MS, timeZone),
  ]);
  const real: number[] = [];
  for (const offset of offsets) {
    const candidate = local.asUtcMs - offset;
    if (offsetMsAt(candidate, timeZone) === offset) real.push(candidate);
  }
  return real.length === 0 ? null : Math.min(...real);
}

export type LocalToUtcResult =
  | { ok: true; iso: string }
  | { ok: false; reason: "format" | "timezone" | "gap" };

/**
 * "2026-07-15T20:00" read in "America/New_York" becomes "2026-07-16T00:00:00.000Z".
 * reason: "format" (not a date and time the form can send, or a year outside 2000 to 2100),
 * "timezone" (a name this runtime does not know), "gap" (that time does not exist there: the
 * clocks jump over it). A time that happens twice gives the first one.
 */
export function zonedLocalToUtc(local: unknown, timeZone: string): LocalToUtcResult {
  const parsed = parseLocalDateTime(local);
  if (parsed === null) return { ok: false, reason: "format" };
  try {
    const instant = firstInstantAt(parsed, timeZone);
    if (instant === null) return { ok: false, reason: "gap" };
    return { ok: true, iso: new Date(instant).toISOString() };
  } catch {
    return { ok: false, reason: "timezone" };
  }
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

/**
 * The way back, for the edit form (step 1.9): an instant as the "YYYY-MM-DDTHH:mm" a
 * datetime-local input wants, as the clocks of that timezone read then. Seconds are added only
 * when they are not zero, so nothing is lost silently. null for an unreadable instant or an
 * unknown timezone.
 */
export function utcToZonedLocal(iso: string, timeZone: string): string | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  try {
    const wall = wallClockAt(instant.getTime(), timeZone);
    const date = `${String(wall.year).padStart(4, "0")}-${pad2(wall.month)}-${pad2(wall.day)}`;
    const time = `${pad2(wall.hour)}:${pad2(wall.minute)}`;
    return wall.second === 0 ? `${date}T${time}` : `${date}T${time}:${pad2(wall.second)}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The create form
// ---------------------------------------------------------------------------

/** What the form can get wrong, before anything is sent to the database. */
export type EventFormError =
  | "title_invalid"
  | "slug_invalid"
  | "starts_invalid" // empty, not a date and time, a date that does not exist, or a year outside 2000 to 2100
  | "ends_invalid"
  | "timezone_invalid"
  | "starts_not_exist" // inside the hour the clocks skip when they jump forward
  | "ends_not_exist"
  | "dates_invalid" // the end is not after the start (also what the database raises)
  | "currency_invalid";

export type EventFormInput = {
  title?: unknown;
  slug?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  timezone?: unknown;
  currency?: unknown;
};

/** The cleaned form: ready for create_event. startsAt and endsAt are UTC instants (ISO 8601). */
export type EventDraft = {
  title: string;
  slug: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  currency: string;
};

export type CleanEventFormOptions = {
  /** The organization's default currency, used when the currency field is empty. */
  defaultCurrency?: string;
};

function isBlank(raw: unknown): boolean {
  return raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "");
}

/**
 * Cleans the whole form. The first problem found is reported, in the order the form shows the
 * fields: title, short address, start and end (as typed), timezone, then whether the start and
 * end exist in that timezone, then end after start, then currency.
 */
export function cleanEventForm(
  raw: EventFormInput,
  options: CleanEventFormOptions = {},
): { ok: true; event: EventDraft } | { ok: false; error: EventFormError } {
  const title = cleanEventTitle(raw.title);
  if (title === null) return { ok: false, error: "title_invalid" };

  const slug = cleanEventSlug(raw.slug, title);
  if (slug === null) return { ok: false, error: "slug_invalid" };

  const starts = parseLocalDateTime(raw.startsAt);
  if (starts === null) return { ok: false, error: "starts_invalid" };
  const ends = parseLocalDateTime(raw.endsAt);
  if (ends === null) return { ok: false, error: "ends_invalid" };

  const timezone = isBlank(raw.timezone) ? DEFAULT_TIMEZONE : cleanTimezone(raw.timezone);
  if (timezone === null) return { ok: false, error: "timezone_invalid" };

  const startMs = firstInstantAt(starts, timezone);
  if (startMs === null) return { ok: false, error: "starts_not_exist" };
  const endMs = firstInstantAt(ends, timezone);
  if (endMs === null) return { ok: false, error: "ends_not_exist" };
  if (endMs <= startMs) return { ok: false, error: "dates_invalid" };

  const currency = cleanCurrency(
    isBlank(raw.currency) ? (options.defaultCurrency ?? DEFAULT_CURRENCY) : raw.currency,
  );
  if (currency === null) return { ok: false, error: "currency_invalid" };

  return {
    ok: true,
    event: {
      title,
      slug,
      startsAt: new Date(startMs).toISOString(),
      endsAt: new Date(endMs).toISOString(),
      timezone,
      currency,
    },
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the create page may have to say about a failed save (form problems and database ones). */
export type EventError = EventFormError | "slug_taken" | "not_allowed" | "not_found" | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what create_event raises (see the header) to a friendly key.
 *
 * Extra cases are mapped because they can still happen without the function's own checks: the
 * check constraints and the unique index from schema v0 (events_title_check, events_slug_check,
 * events_currency_check, events_slug_key) and a currency longer than char(3).
 *
 * An expired session reaches the database as "anon" and fails with 42501, so it reads as
 * not_allowed here, the same way the member, invitation and settings actions treat it.
 */
export function mapEventError(error: DbError): EventError {
  const message = error.message ?? "";
  if (message.includes("title_invalid") || message.includes("events_title_check")) return "title_invalid";
  if (message.includes("slug_taken") || message.includes("events_slug_key") || error.code === "23505") {
    return "slug_taken";
  }
  if (message.includes("slug_invalid") || message.includes("events_slug_check")) return "slug_invalid";
  if (message.includes("timezone_invalid")) return "timezone_invalid";
  if (message.includes("dates_invalid")) return "dates_invalid";
  if (
    message.includes("currency_invalid") ||
    message.includes("events_currency_check") ||
    message.includes("value too long for type character(3)")
  ) {
    return "currency_invalid";
  }
  if (message.includes("organization_not_found") || error.code === "P0002") return "not_found";
  if (
    error.code === "42501" ||
    error.code === "28000" ||
    message.includes("not allowed") ||
    message.includes("not authenticated")
  ) {
    return "not_allowed";
  }
  return "generic";
}

// ---------------------------------------------------------------------------
// Showing the result on the create form (step 1.8 Part C)
// ---------------------------------------------------------------------------

/** The part of the form a failed save is about. */
export type EventErrorField = "title" | "slug" | "starts" | "ends" | "timezone" | "currency";

/**
 * Which field an error belongs to, so its message can sit right under that field. null means the
 * message is about the whole form (not allowed, not found, generic). dates_invalid goes under the
 * end field: that is the one to change.
 */
export function eventErrorField(error: EventError): EventErrorField | null {
  switch (error) {
    case "title_invalid":
      return "title";
    case "slug_invalid":
    case "slug_taken":
      return "slug";
    case "starts_invalid":
    case "starts_not_exist":
      return "starts";
    case "ends_invalid":
    case "ends_not_exist":
    case "dates_invalid":
      return "ends";
    case "timezone_invalid":
      return "timezone";
    case "currency_invalid":
      return "currency";
    default:
      return null;
  }
}
