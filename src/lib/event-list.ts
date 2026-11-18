// Pure helpers for the organization home's events list (step 1.8 Part C1): which events count as
// upcoming and which as past, in what order, and which timezone a row is shown in. No database or
// framework imports, so they are easy to unit test.
//
// The rule, in one line: upcoming = ends_at is now or later, soonest start first; past = ends_at
// is before now, most recent start first.
//
// So an event that has started but not ended yet (it is happening tonight) is still "upcoming"
// and stays at the top until it is over. Two events that start at the same moment keep a stable
// order: the one that ends first, then by id. A row whose dates cannot be read (the columns are
// not null, so this is only a guard) goes to the bottom of "past" instead of breaking the page.

import { DEFAULT_TIMEZONE } from "./constants";
import { cleanTimezone } from "./events";

/** Same values as the database enum event_status. */
export const EVENT_STATUSES = ["draft", "published", "sales_closed", "ended", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** A status the page has a label for. A value added to the enum later falls back to the raw text. */
export function isEventStatus(value: unknown): value is EventStatus {
  return typeof value === "string" && (EVENT_STATUSES as readonly string[]).includes(value);
}

/** What the grouping needs from a row. Anything else on the row is carried along untouched. */
export type TimedEvent = {
  id: string;
  startsAt: string; // ISO 8601 instant (timestamptz)
  endsAt: string;
};

function toMs(iso: string): number {
  return new Date(iso).getTime(); // NaN when unreadable
}

// NaN breaks sorting (every comparison with it is false), so an unreadable date sorts as the
// earliest possible instant.
function sortKey(iso: string): number {
  const ms = toMs(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Splits events into upcoming and past (see the rule in the header). The input is not changed.
 * `now` is a Date or milliseconds; an event that ends exactly at `now` is still upcoming.
 */
export function groupEventsByTime<T extends TimedEvent>(
  events: readonly T[],
  now: Date | number,
): { upcoming: T[]; past: T[] } {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const event of events) {
    const endsMs = toMs(event.endsAt);
    if (!Number.isNaN(endsMs) && endsMs >= nowMs) upcoming.push(event);
    else past.push(event);
  }

  upcoming.sort(
    (a, b) =>
      sortKey(a.startsAt) - sortKey(b.startsAt) ||
      sortKey(a.endsAt) - sortKey(b.endsAt) ||
      compareIds(a.id, b.id),
  );
  // Most recent first. Subtracting two -Infinity values gives NaN, so compare explicitly.
  past.sort((a, b) => {
    const byStart = sortKey(b.startsAt) - sortKey(a.startsAt);
    if (byStart !== 0 && !Number.isNaN(byStart)) return byStart;
    const byEnd = sortKey(b.endsAt) - sortKey(a.endsAt);
    if (byEnd !== 0 && !Number.isNaN(byEnd)) return byEnd;
    return compareIds(a.id, b.id);
  });
  return { upcoming, past };
}

/**
 * The timezone to format a row in: the event's own, or DEFAULT_TIMEZONE when the stored name is
 * not one this runtime knows. create_event only stores names the database knows, but the column
 * has no check of its own, and a bad name would make Intl throw and take the whole page down.
 */
export function eventTimeZone(raw: string | null | undefined): string {
  return cleanTimezone(raw) ?? DEFAULT_TIMEZONE;
}
