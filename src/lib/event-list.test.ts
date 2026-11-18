import { describe, expect, it } from "vitest";
import { DEFAULT_TIMEZONE } from "./constants";
import {
  EVENT_STATUSES,
  eventTimeZone,
  groupEventsByTime,
  isEventStatus,
  type TimedEvent,
} from "./event-list";

const NOW = Date.parse("2026-11-12T12:00:00.000Z");

const event = (id: string, startsAt: string, endsAt: string): TimedEvent => ({ id, startsAt, endsAt });
const ids = (events: TimedEvent[]): string[] => events.map((e) => e.id);

describe("groupEventsByTime", () => {
  it("puts events that have not ended into upcoming, soonest start first", () => {
    const later = event("later", "2026-12-20T22:00:00Z", "2026-12-21T04:00:00Z");
    const sooner = event("sooner", "2026-11-20T22:00:00Z", "2026-11-21T04:00:00Z");
    const { upcoming, past } = groupEventsByTime([later, sooner], NOW);
    expect(ids(upcoming)).toEqual(["sooner", "later"]);
    expect(past).toEqual([]);
  });

  it("puts events that have ended into past, most recent start first", () => {
    const older = event("older", "2026-09-01T22:00:00Z", "2026-09-02T04:00:00Z");
    const recent = event("recent", "2026-11-01T22:00:00Z", "2026-11-02T04:00:00Z");
    const { upcoming, past } = groupEventsByTime([older, recent], NOW);
    expect(upcoming).toEqual([]);
    expect(ids(past)).toEqual(["recent", "older"]);
  });

  it("keeps an event that is happening right now in upcoming", () => {
    const tonight = event("tonight", "2026-11-12T10:00:00Z", "2026-11-12T16:00:00Z");
    expect(ids(groupEventsByTime([tonight], NOW).upcoming)).toEqual(["tonight"]);
  });

  it("counts an event that ends exactly now as upcoming, and one second earlier as past", () => {
    const endsNow = event("ends-now", "2026-11-12T06:00:00Z", "2026-11-12T12:00:00Z");
    const endedJustBefore = event("just-before", "2026-11-12T05:00:00Z", "2026-11-12T11:59:59Z");
    const { upcoming, past } = groupEventsByTime([endsNow, endedJustBefore], NOW);
    expect(ids(upcoming)).toEqual(["ends-now"]);
    expect(ids(past)).toEqual(["just-before"]);
  });

  it("puts the event in progress ahead of ones that start later", () => {
    const inProgress = event("in-progress", "2026-11-12T09:00:00Z", "2026-11-12T15:00:00Z");
    const tomorrow = event("tomorrow", "2026-11-13T09:00:00Z", "2026-11-13T15:00:00Z");
    expect(ids(groupEventsByTime([tomorrow, inProgress], NOW).upcoming)).toEqual([
      "in-progress",
      "tomorrow",
    ]);
  });

  it("splits a mixed list into both groups", () => {
    const list = [
      event("past-1", "2026-10-01T20:00:00Z", "2026-10-02T02:00:00Z"),
      event("up-2", "2026-12-01T20:00:00Z", "2026-12-02T02:00:00Z"),
      event("up-1", "2026-11-15T20:00:00Z", "2026-11-16T02:00:00Z"),
      event("past-2", "2026-11-05T20:00:00Z", "2026-11-06T02:00:00Z"),
    ];
    const { upcoming, past } = groupEventsByTime(list, NOW);
    expect(ids(upcoming)).toEqual(["up-1", "up-2"]);
    expect(ids(past)).toEqual(["past-2", "past-1"]);
  });

  it("returns two empty lists for no events", () => {
    expect(groupEventsByTime([], NOW)).toEqual({ upcoming: [], past: [] });
  });

  it("orders events that start together by end, then by id, whatever the input order", () => {
    const a = event("a", "2026-11-20T20:00:00Z", "2026-11-21T02:00:00Z");
    const b = event("b", "2026-11-20T20:00:00Z", "2026-11-21T02:00:00Z");
    const shorter = event("z", "2026-11-20T20:00:00Z", "2026-11-20T23:00:00Z");
    expect(ids(groupEventsByTime([b, a, shorter], NOW).upcoming)).toEqual(["z", "a", "b"]);
    expect(ids(groupEventsByTime([shorter, a, b], NOW).upcoming)).toEqual(["z", "a", "b"]);
  });

  it("sends a row with unreadable dates to the bottom of past instead of throwing", () => {
    const broken = event("broken", "not a date", "also not a date");
    const old = event("old", "2026-01-01T20:00:00Z", "2026-01-02T02:00:00Z");
    const another = event("another", "bad", "bad");
    const { upcoming, past } = groupEventsByTime([broken, old, another], NOW);
    expect(upcoming).toEqual([]);
    expect(ids(past)).toEqual(["old", "another", "broken"]);
  });

  it("accepts a Date as well as milliseconds", () => {
    const tonight = event("tonight", "2026-11-12T10:00:00Z", "2026-11-12T16:00:00Z");
    expect(ids(groupEventsByTime([tonight], new Date(NOW)).upcoming)).toEqual(["tonight"]);
  });

  it("does not change the list it is given, and carries extra fields along", () => {
    const first = { ...event("b", "2026-12-01T20:00:00Z", "2026-12-02T02:00:00Z"), title: "B" };
    const second = { ...event("a", "2026-11-15T20:00:00Z", "2026-11-16T02:00:00Z"), title: "A" };
    const input = [first, second];
    const { upcoming } = groupEventsByTime(input, NOW);
    expect(input).toEqual([first, second]);
    expect(upcoming.map((e) => e.title)).toEqual(["A", "B"]);
  });
});

describe("isEventStatus", () => {
  it("accepts exactly the five database statuses", () => {
    expect([...EVENT_STATUSES]).toEqual(["draft", "published", "sales_closed", "ended", "cancelled"]);
    for (const status of EVENT_STATUSES) expect(isEventStatus(status)).toBe(true);
  });

  it("refuses anything else", () => {
    for (const value of ["archived", "", "Draft", null, undefined, 3]) {
      expect(isEventStatus(value)).toBe(false);
    }
  });
});

describe("eventTimeZone", () => {
  it("keeps the event's own timezone", () => {
    expect(eventTimeZone("America/New_York")).toBe("America/New_York");
    expect(eventTimeZone("America/Asuncion")).toBe("America/Asuncion");
    expect(eventTimeZone("UTC")).toBe("UTC");
  });

  it("falls back to the default for a name that cannot be used", () => {
    for (const value of ["Not/AZone", "EST", "+03:00", "", null, undefined]) {
      expect(eventTimeZone(value)).toBe(DEFAULT_TIMEZONE);
    }
  });
});
