// Pure helpers for the "edit event" form (step 1.9, Part A): cleaning what the form sends,
// turning the typed start and end into real instants in the event's own timezone, and making the
// errors of the database function update_event (Part B) read friendly. No database or framework
// imports, so they are easy to unit test. update_event stays the real authority: everything here
// only cleans the values, tells the person which field to fix, and makes database errors friendly.
// If a rule here and the database ever disagree, the database wins and the person sees a
// friendly error instead of a broken save. Builds on events.ts (title, timezone, local time <->
// UTC) and org-settings.ts (one-line cleaning, character counting); nothing is copied from them.
//
// What can be edited here: title, description, start and end, timezone, venue name, address, map
// link, category, city. What cannot: the slug (the link may already be shared), the currency, the
// status, the listing, the settings and the cover image (steps 1.9c and 1.10).
//
// The rules:
//   * Title: as in events.ts (2 to 140 characters after cleaning, one line).
//   * Description: several lines. Line breaks are kept (any of CRLF, CR and LF become LF), each
//     line is cleaned like one line (control characters and runs of spaces collapse, ends
//     trimmed), at most one blank line in a row, the whole text trimmed. At most 5000 characters.
//   * Venue name 120, address 200, category 60, city 80 characters, each one line. Category is
//     free text: there is no fixed list yet.
//   * Map link: "https://" and a host, no spaces, no "user@" part, at most 500 characters. The
//     scheme is lower-cased ("Https://" is what a phone keyboard types); the rest is left as typed.
//   * Every optional field left empty means "not set" and is sent as null. Too long is refused
//     with its own error and is NEVER cut short. Lengths are counted in characters the way
//     Postgres length() counts them (charLength), so a line break counts as one.
//   * Timezone: as in events.ts, except that EMPTY IS REFUSED here (timezone_invalid). On create
//     an empty timezone means the default; on edit it would silently move a published event.
//   * Start and end: what <input type="datetime-local"> sends, meant in the event's timezone,
//     with the same rules as events.ts (a time inside the clocks-forward gap is refused, a time
//     that happens twice takes the first one, years 2000 to 2100 only in the app). The end must
//     be after the start. Changing only the timezone keeps the typed clock times and moves the
//     instants; that is a rule of the page (1.9b), not of this file. Known limit: a stored instant
//     in the SECOND pass of a repeated hour (clocks going back) is shown as the clock time of the
//     first pass, so saving the form untouched moves it one hour earlier. The form has no way to
//     say "the second one"; the page (1.9b) may warn about it.
//   * Statuses: draft, published and sales_closed can be edited. ended, cancelled and any status
//     this file does not know are locked (event_locked): it fails closed.
//
// What Part B writes update_event to raise (SQLSTATE in brackets), in this order, the first
// problem being the one reported:
//   not authenticated [28000] · not allowed [42501] · event_locked [55000]
//   title_invalid, description_too_long, timezone_invalid, dates_invalid, venue_name_too_long,
//   address_too_long, map_url_too_long, map_url_invalid, category_too_long, city_too_long [22023]
//   event_not_found [P0002]
// not allowed also answers an unknown event, so nobody can probe which event ids exist;
// event_not_found is only left for the event disappearing between the first check and the lock.
// event_locked is checked right after authority (an event that cannot be edited at all outranks
// bad values) and again after the lock is taken, because a status may change while a call waits.
//
// What the database must check for itself, because it cannot trust this file:
//   * authority: owner or manager of the EVENT'S organization, before anything else, and again
//     after the organization lock (a removal or a suspension may commit meanwhile);
//   * the status: only draft, published and sales_closed (anything else is event_locked);
//   * the title: 2 to 140 characters after trimming (length() counts characters, like charLength);
//   * the description: after trimming, "" becomes null; at most 5000 characters. The database
//     does NOT re-clean lines: a CRLF sent straight to it counts as two characters;
//   * venue name, address, category, city: after trimming "" becomes null; at most 120, 200, 60
//     and 80 characters. One-line-ness is the app's job, as with the title in create_event;
//   * the map link: after trimming "" becomes null; at most 500 characters (checked first, so a
//     huge value never reaches the pattern); then ^https://[^[:space:][:cntrl:]/?#@]+
//     ([/?#][^[:space:][:cntrl:]]*)?$ (lower-case scheme, a host, no user part, no spaces). The
//     database does not lower-case the scheme: it refuses "Https://";
//   * the timezone: an exact name in pg_timezone_names (private.timezone_ok), empty included;
//   * the dates: both present and finite, and ends_at later than starts_at. No year-range check
//     and no future check here, as in create_event;
//   * what changed: compared value by value, and nothing is written (no audit entry either) when
//     nothing differs. The audit entry (event.updated) holds field NAMES only, never values.

import { cleanEventTitle, cleanTimezone, utcToZonedLocal, zonedLocalToUtc } from "./events";
import { charLength, cleanOneLine } from "./org-settings";

// ---------------------------------------------------------------------------
// Limits and statuses
// ---------------------------------------------------------------------------

export const EVENT_DESCRIPTION_MAX = 5000;
export const EVENT_VENUE_NAME_MAX = 120;
export const EVENT_ADDRESS_MAX = 200;
export const EVENT_MAP_URL_MAX = 500;
export const EVENT_CATEGORY_MAX = 60;
export const EVENT_CITY_MAX = 80;

/** The statuses an event can still be edited in. Everything else (and anything unknown) is locked. */
export const EDITABLE_EVENT_STATUSES = ["draft", "published", "sales_closed"] as const;

/** Can an event in this status be edited? Fails closed: an unknown or missing status is no. */
export function isEventEditable(status: unknown): boolean {
  return typeof status === "string" && (EDITABLE_EVENT_STATUSES as readonly string[]).includes(status);
}

// ---------------------------------------------------------------------------
// Optional text fields
// ---------------------------------------------------------------------------

/** An optional field once cleaned: its value (null when empty), or why it was refused. */
export type OptionalTextResult =
  | { ok: true; value: string | null }
  | { ok: false; reason: "too_long" | "invalid" };

function checkedText(text: string, max: number): OptionalTextResult {
  if (text === "") return { ok: true, value: null };
  return charLength(text) <= max ? { ok: true, value: text } : { ok: false, reason: "too_long" };
}

/** An optional one-line field (venue name, address, category, city). Empty means null; too long is refused. */
export function cleanOptionalLine(raw: unknown, max: number): OptionalTextResult {
  return checkedText(cleanOneLine(raw), max);
}

/**
 * The description: line breaks kept, each line cleaned like one line, at most one blank line in a
 * row, trimmed. Empty means null. (Composed from cleanOneLine: the multi-line cleaner in
 * org-settings.ts is private.)
 */
export function cleanEventDescription(raw: unknown): OptionalTextResult {
  if (typeof raw !== "string") return { ok: true, value: null };
  const text = raw
    .split(/\r\n|\r|\n/)
    .map(cleanOneLine)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return checkedText(text, EVENT_DESCRIPTION_MAX);
}

// "https://", then a host (no spaces, no controls, no / ? # @), then optionally a path, query or
// fragment (no spaces, no controls). \p{Cc} instead of a raw control-character range, so there is
// no raw control character in the pattern. The database pattern is the same one.
const MAP_URL_SHAPE = /^https:\/\/[^\s\p{Cc}/?#@]+(?:[/?#][^\s\p{Cc}]*)?$/u;

/**
 * The map link: one line, "https://" only (the scheme is lower-cased), a host, no spaces, no user
 * part. Empty means null. Too long is checked before the shape, as in the database.
 */
export function cleanMapUrl(raw: unknown): OptionalTextResult {
  const text = cleanOneLine(raw);
  if (text === "") return { ok: true, value: null };
  if (charLength(text) > EVENT_MAP_URL_MAX) return { ok: false, reason: "too_long" };
  const value = /^https:\/\//i.test(text) ? `https://${text.slice(8)}` : text;
  return MAP_URL_SHAPE.test(value) ? { ok: true, value } : { ok: false, reason: "invalid" };
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export type EventEditFormError =
  | "title_invalid"
  | "description_too_long"
  | "timezone_invalid" // empty, not an IANA name with an area and a place, or not UTC
  | "starts_invalid" // empty, not a date and time, a date that does not exist, or a year outside 2000 to 2100
  | "ends_invalid"
  | "starts_not_exist" // inside the hour the clocks skip when they jump forward
  | "ends_not_exist"
  | "dates_invalid" // the end is not after the start (also what the database raises)
  | "venue_name_too_long"
  | "address_too_long"
  | "map_url_too_long"
  | "map_url_invalid" // not a plain https:// address
  | "category_too_long"
  | "city_too_long";

export type EventEditFormInput = {
  title?: unknown;
  description?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  timezone?: unknown;
  venueName?: unknown;
  address?: unknown;
  mapUrl?: unknown;
  category?: unknown;
  city?: unknown;
};

/** The cleaned form: ready for update_event. startsAt and endsAt are UTC instants (ISO 8601). */
export type EventUpdate = {
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  venueName: string | null;
  address: string | null;
  mapUrl: string | null;
  category: string | null;
  city: string | null;
};

export type CleanEventEditResult = { ok: true; update: EventUpdate } | { ok: false; error: EventEditFormError };

const fail = (error: EventEditFormError): CleanEventEditResult => ({ ok: false, error });

// What zonedLocalToUtc says when it refuses, as the form's error for the start and for the end.
const INSTANT_ERROR = {
  starts: { format: "starts_invalid", gap: "starts_not_exist", timezone: "timezone_invalid" },
  ends: { format: "ends_invalid", gap: "ends_not_exist", timezone: "timezone_invalid" },
} as const;

/**
 * Cleans the edit form. The problems are reported in the order update_event checks them: title,
 * description, timezone, start, end, dates, venue name, address, map link, category, city. Every
 * value is sent every time (null for an optional field left empty), so an update is always the
 * whole form.
 */
export function cleanEventEditForm(input: EventEditFormInput): CleanEventEditResult {
  const title = cleanEventTitle(input.title);
  if (title === null) return fail("title_invalid");

  const description = cleanEventDescription(input.description);
  if (!description.ok) return fail("description_too_long");

  const timezone = cleanTimezone(input.timezone); // empty is refused here, unlike on create
  if (timezone === null) return fail("timezone_invalid");

  const starts = zonedLocalToUtc(input.startsAt, timezone);
  if (!starts.ok) return fail(INSTANT_ERROR.starts[starts.reason]);
  const ends = zonedLocalToUtc(input.endsAt, timezone);
  if (!ends.ok) return fail(INSTANT_ERROR.ends[ends.reason]);
  if (Date.parse(ends.iso) <= Date.parse(starts.iso)) return fail("dates_invalid");

  const venueName = cleanOptionalLine(input.venueName, EVENT_VENUE_NAME_MAX);
  if (!venueName.ok) return fail("venue_name_too_long");
  const address = cleanOptionalLine(input.address, EVENT_ADDRESS_MAX);
  if (!address.ok) return fail("address_too_long");
  const mapUrl = cleanMapUrl(input.mapUrl);
  if (!mapUrl.ok) return fail(mapUrl.reason === "too_long" ? "map_url_too_long" : "map_url_invalid");
  const category = cleanOptionalLine(input.category, EVENT_CATEGORY_MAX);
  if (!category.ok) return fail("category_too_long");
  const city = cleanOptionalLine(input.city, EVENT_CITY_MAX);
  if (!city.ok) return fail("city_too_long");

  return {
    ok: true,
    update: {
      title,
      description: description.value,
      startsAt: starts.iso,
      endsAt: ends.iso,
      timezone,
      venueName: venueName.value,
      address: address.value,
      mapUrl: mapUrl.value,
      category: category.value,
      city: city.value,
    },
  };
}

// ---------------------------------------------------------------------------
// Prefilling the form
// ---------------------------------------------------------------------------

/** The columns of an event row that the edit form shows (snake_case, as the database returns them). */
export type EventEditSource = {
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  venue_name: string | null;
  address: string | null;
  map_url: string | null;
  category: string | null;
  city: string | null;
};

/** What the form's inputs hold: every value a string, null shown as empty. */
export type EventEditFormValues = {
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  venueName: string;
  address: string;
  mapUrl: string;
  category: string;
  city: string;
};

/**
 * The form's starting values for an event. The start and end are shown in the event's OWN
 * timezone (as typed into a datetime-local input). The stored timezone is shown as it is, even a
 * name this app would not accept (the database list is a little wider): the person then has to
 * fix it, instead of the form quietly showing the times in another zone. A start or end that
 * cannot be converted is shown empty, which the form refuses until it is filled in.
 */
export function eventEditFormValues(event: EventEditSource): EventEditFormValues {
  return {
    title: event.title,
    description: event.description ?? "",
    startsAt: utcToZonedLocal(event.starts_at, event.timezone) ?? "",
    endsAt: utcToZonedLocal(event.ends_at, event.timezone) ?? "",
    timezone: event.timezone,
    venueName: event.venue_name ?? "",
    address: event.address ?? "",
    mapUrl: event.map_url ?? "",
    category: event.category ?? "",
    city: event.city ?? "",
  };
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Everything the edit page may have to say about a failed save (form problems and database ones). */
export type EventUpdateError = EventEditFormError | "event_locked" | "not_allowed" | "not_found" | "generic";

type DbError = { message?: string | null; code?: string | null };

/**
 * Maps what update_event raises (see the header) to a friendly key.
 *
 * Extra cases are mapped because they can still happen without the function's own checks: the
 * table's title check (events_title_check) and its dates check (events_check, matched WITH its
 * quotes, because events_check1 is a different check). An expired session reaches the database
 * as "anon" and fails with 42501, so it reads as not_allowed, the same way the other actions
 * treat it. A missing column grant ("permission denied") is 42501 too.
 */
export function mapEventUpdateError(error: DbError): EventUpdateError {
  const message = error.message ?? "";
  if (message.includes("event_locked")) return "event_locked";
  if (message.includes("title_invalid") || message.includes("events_title_check")) return "title_invalid";
  if (message.includes("description_too_long")) return "description_too_long";
  if (message.includes("timezone_invalid")) return "timezone_invalid";
  if (message.includes("dates_invalid") || message.includes('"events_check"')) return "dates_invalid";
  if (message.includes("venue_name_too_long")) return "venue_name_too_long";
  if (message.includes("address_too_long")) return "address_too_long";
  if (message.includes("map_url_too_long")) return "map_url_too_long";
  if (message.includes("map_url_invalid")) return "map_url_invalid";
  if (message.includes("category_too_long")) return "category_too_long";
  if (message.includes("city_too_long")) return "city_too_long";
  if (message.includes("event_not_found") || error.code === "P0002") return "not_found";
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

/** The part of the form a failed save is about. */
export type EventUpdateErrorField =
  | "title"
  | "description"
  | "starts"
  | "ends"
  | "timezone"
  | "venue_name"
  | "address"
  | "map_url"
  | "category"
  | "city";

/**
 * Which field an error belongs to, so its message can sit right under that field. null means the
 * message is about the whole form (locked, not allowed, not found, generic). As in the create
 * form, dates_invalid points at the end.
 */
export function eventUpdateErrorField(error: EventUpdateError): EventUpdateErrorField | null {
  switch (error) {
    case "title_invalid":
      return "title";
    case "description_too_long":
      return "description";
    case "starts_invalid":
    case "starts_not_exist":
      return "starts";
    case "ends_invalid":
    case "ends_not_exist":
    case "dates_invalid":
      return "ends";
    case "timezone_invalid":
      return "timezone";
    case "venue_name_too_long":
      return "venue_name";
    case "address_too_long":
      return "address";
    case "map_url_too_long":
    case "map_url_invalid":
      return "map_url";
    case "category_too_long":
      return "category";
    case "city_too_long":
      return "city";
    default:
      return null;
  }
}
