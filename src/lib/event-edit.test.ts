import { describe, expect, it } from "vitest";
import {
  cleanEventDescription,
  cleanEventEditForm,
  cleanMapUrl,
  cleanOptionalLine,
  EDITABLE_EVENT_STATUSES,
  EVENT_ADDRESS_MAX,
  EVENT_CATEGORY_MAX,
  EVENT_CITY_MAX,
  EVENT_DESCRIPTION_MAX,
  EVENT_MAP_URL_MAX,
  EVENT_VENUE_NAME_MAX,
  eventEditFormValues,
  eventUpdateErrorField,
  isEventEditable,
  mapEventUpdateError,
  type EventEditFormError,
  type EventEditFormInput,
  type EventEditSource,
  type EventUpdateError,
} from "./event-edit";

const rep = (text: string, times: number) => text.repeat(times);

describe("limits", () => {
  it("are the ones the header promises", () => {
    expect(EVENT_DESCRIPTION_MAX).toBe(5000);
    expect(EVENT_VENUE_NAME_MAX).toBe(120);
    expect(EVENT_ADDRESS_MAX).toBe(200);
    expect(EVENT_MAP_URL_MAX).toBe(500);
    expect(EVENT_CATEGORY_MAX).toBe(60);
    expect(EVENT_CITY_MAX).toBe(80);
  });
});

describe("isEventEditable", () => {
  it("lists draft, published and sales_closed", () => {
    expect([...EDITABLE_EVENT_STATUSES]).toEqual(["draft", "published", "sales_closed"]);
  });
  it.each(["draft", "published", "sales_closed"])("allows %s", (status) => {
    expect(isEventEditable(status)).toBe(true);
  });
  it.each(["ended", "cancelled"])("locks %s", (status) => {
    expect(isEventEditable(status)).toBe(false);
  });
  it.each(["archived", "Draft", " draft", "", null, undefined, 5])("fails closed for %s", (status) => {
    expect(isEventEditable(status)).toBe(false);
  });
});

describe("cleanOptionalLine", () => {
  it("turns empty, blank and non-text values into null", () => {
    for (const raw of ["", "   ", "\t\n", null, undefined, 5, {}]) {
      expect(cleanOptionalLine(raw, 10)).toEqual({ ok: true, value: null });
    }
  });
  it("trims, collapses spaces and makes it one line", () => {
    expect(cleanOptionalLine("  Club \t  Nova\nBar  ", 40)).toEqual({ ok: true, value: "Club Nova Bar" });
  });
  it("accepts exactly the maximum and refuses one more, never cutting", () => {
    expect(cleanOptionalLine(rep("a", 10), 10)).toEqual({ ok: true, value: rep("a", 10) });
    expect(cleanOptionalLine(rep("a", 11), 10)).toEqual({ ok: false, reason: "too_long" });
  });
  it("counts characters the way Postgres does (an emoji is one)", () => {
    expect(cleanOptionalLine(rep("🎉", 10), 10).ok).toBe(true);
    expect(cleanOptionalLine(rep("🎉", 11), 10).ok).toBe(false);
  });
  it("measures after cleaning, so padding does not count", () => {
    expect(cleanOptionalLine(`   ${rep("a", 10)}   `, 10).ok).toBe(true);
  });
});

describe("cleanEventDescription", () => {
  it("turns empty and non-text values into null", () => {
    for (const raw of ["", "  \n \r\n\t ", null, undefined, 7]) {
      expect(cleanEventDescription(raw)).toEqual({ ok: true, value: null });
    }
  });
  it("keeps the line breaks", () => {
    expect(cleanEventDescription("Doors at 22:00\nDJ set at 00:00")).toEqual({
      ok: true,
      value: "Doors at 22:00\nDJ set at 00:00",
    });
  });
  it("turns CRLF and CR into LF", () => {
    expect(cleanEventDescription("a\r\nb\rc\nd")).toEqual({ ok: true, value: "a\nb\nc\nd" });
  });
  it("cleans each line like one line", () => {
    expect(cleanEventDescription("  one   two \t three  \n   next  line ")).toEqual({
      ok: true,
      value: "one two three\nnext line",
    });
  });
  it("allows at most one blank line in a row and trims the ends", () => {
    expect(cleanEventDescription("\n\n a \n\n\n\n b \n\n")).toEqual({ ok: true, value: "a\n\nb" });
  });
  it("counts a line break as one character", () => {
    const exact = `${rep("a", 2499)}\n${rep("b", 2500)}`;
    expect(exact.length).toBe(EVENT_DESCRIPTION_MAX);
    expect(cleanEventDescription(exact)).toEqual({ ok: true, value: exact });
    expect(cleanEventDescription(`${exact}b`)).toEqual({ ok: false, reason: "too_long" });
  });
  it("counts a CRLF as one character too, because it becomes LF first", () => {
    const crlf = `${rep("a", 2499)}\r\n${rep("b", 2500)}`;
    expect(cleanEventDescription(crlf).ok).toBe(true);
  });
});

describe("cleanMapUrl", () => {
  it("turns empty and non-text values into null", () => {
    for (const raw of ["", "   ", null, undefined, 3]) {
      expect(cleanMapUrl(raw)).toEqual({ ok: true, value: null });
    }
  });
  it.each([
    "https://maps.app.goo.gl/AbC123",
    "https://www.google.com/maps/place/Club+Nova/@-25.28,-57.63,17z",
    "https://example.com",
    "https://example.com:8443/map",
    "https://example.com?q=club",
    "https://example.com#where",
    "https://maps.example.com/a%20b/c_d-e~f",
  ])("accepts %s", (url) => {
    expect(cleanMapUrl(url)).toEqual({ ok: true, value: url });
  });
  it("trims the ends", () => {
    expect(cleanMapUrl("  https://example.com/x \n")).toEqual({ ok: true, value: "https://example.com/x" });
  });
  it("lower-cases the scheme only", () => {
    expect(cleanMapUrl("Https://Maps.Example.com/ABC")).toEqual({ ok: true, value: "https://Maps.Example.com/ABC" });
    expect(cleanMapUrl("HTTPS://example.com")).toEqual({ ok: true, value: "https://example.com" });
  });
  it.each([
    "http://example.com",
    "ftp://example.com",
    "javascript:alert(1)",
    "data:text/html,hi",
    "//example.com/x",
    "example.com/maps",
    "www.example.com",
    "https:/example.com",
    "https://",
    "https:///path",
    "https://?q=1",
    "https://#x",
    "https://user@example.com",
    "https://google.com@evil.example/x",
    "https://user:pass@example.com",
    "https://exa mple.com",
    "https://example.com/a b",
    "https://example.com/a\nb",
    "see https://example.com",
  ])("refuses %s", (url) => {
    expect(cleanMapUrl(url)).toEqual({ ok: false, reason: "invalid" });
  });
  it("accepts exactly 500 characters and refuses one more, never cutting", () => {
    const prefix = "https://example.com/";
    const exact = prefix + rep("a", EVENT_MAP_URL_MAX - prefix.length);
    expect(exact.length).toBe(EVENT_MAP_URL_MAX);
    expect(cleanMapUrl(exact)).toEqual({ ok: true, value: exact });
    expect(cleanMapUrl(`${exact}a`)).toEqual({ ok: false, reason: "too_long" });
  });
  it("reports too long before the shape, as the database does", () => {
    expect(cleanMapUrl(`http://example.com/${rep("a", 600)}`)).toEqual({ ok: false, reason: "too_long" });
  });
});

// New York is -05:00 in December and -04:00 in summer: easy to check by hand, and the clocks change
// on 2026-11-01 (back) and 2027-03-14 (forward), which the daylight-saving cases use.
const valid: EventEditFormInput = {
  title: "Noche de Cumbia",
  description: "Doors at 22:00\nDJ set at midnight",
  startsAt: "2026-12-05T22:00",
  endsAt: "2026-12-06T04:00",
  timezone: "America/New_York",
  venueName: "Club Nova",
  address: "Av. Mariscal López 1234",
  mapUrl: "https://maps.app.goo.gl/AbC123",
  category: "Nightlife",
  city: "Asunción",
};
const clean = (over: EventEditFormInput = {}) => cleanEventEditForm({ ...valid, ...over });
const errorOf = (over: EventEditFormInput) => {
  const result = clean(over);
  return result.ok ? null : result.error;
};

describe("cleanEventEditForm: good forms", () => {
  it("returns every field, with the dates as UTC instants", () => {
    expect(clean()).toEqual({
      ok: true,
      update: {
        title: "Noche de Cumbia",
        description: "Doors at 22:00\nDJ set at midnight",
        startsAt: "2026-12-06T03:00:00.000Z",
        endsAt: "2026-12-06T09:00:00.000Z",
        timezone: "America/New_York",
        venueName: "Club Nova",
        address: "Av. Mariscal López 1234",
        mapUrl: "https://maps.app.goo.gl/AbC123",
        category: "Nightlife",
        city: "Asunción",
      },
    });
  });
  it("sends null for every optional field left empty", () => {
    const result = clean({ description: "", venueName: " ", address: undefined, mapUrl: "", category: null, city: "\n" });
    expect(result.ok && result.update).toEqual({
      title: "Noche de Cumbia",
      description: null,
      startsAt: "2026-12-06T03:00:00.000Z",
      endsAt: "2026-12-06T09:00:00.000Z",
      timezone: "America/New_York",
      venueName: null,
      address: null,
      mapUrl: null,
      category: null,
      city: null,
    });
  });
  it("cleans the one-line fields and keeps the description's lines", () => {
    const result = clean({
      title: "  Noche \t de   Cumbia ",
      venueName: " Club\nNova ",
      description: " a \r\n\r\n\r\n\r\n b ",
      mapUrl: " Https://maps.app.goo.gl/AbC123 ",
    });
    expect(result.ok && result.update.title).toBe("Noche de Cumbia");
    expect(result.ok && result.update.venueName).toBe("Club Nova");
    expect(result.ok && result.update.description).toBe("a\n\nb");
    expect(result.ok && result.update.mapUrl).toBe("https://maps.app.goo.gl/AbC123");
  });
  it("fixes the letter case of the timezone and accepts UTC", () => {
    const lower = clean({ timezone: "america/new_york" });
    expect(lower.ok && lower.update.timezone).toBe("America/New_York");
    const utc = clean({ timezone: "utc" });
    expect(utc.ok && utc.update.timezone).toBe("UTC");
  });
  it("keeps the typed clock times when only the timezone changes, so the instants move", () => {
    const ny = clean();
    const utc = clean({ timezone: "UTC" });
    expect(ny.ok && ny.update.startsAt).toBe("2026-12-06T03:00:00.000Z");
    expect(utc.ok && utc.update.startsAt).toBe("2026-12-05T22:00:00.000Z");
  });
  it("accepts seconds, a title of exactly 140 characters, and a start in the past", () => {
    expect(clean({ startsAt: "2026-12-05T22:00:30" }).ok).toBe(true);
    expect(clean({ title: rep("t", 140) }).ok).toBe(true);
    expect(clean({ startsAt: "2020-01-01T10:00", endsAt: "2020-01-01T12:00" }).ok).toBe(true);
  });
  it("takes the first pass of a repeated hour, and the same instants in summer", () => {
    const fold = clean({ startsAt: "2026-11-01T01:30", endsAt: "2026-11-01T05:00" });
    expect(fold.ok && fold.update.startsAt).toBe("2026-11-01T05:30:00.000Z"); // EDT, -04:00
    const summer = clean({ startsAt: "2026-07-10T22:00", endsAt: "2026-07-11T03:00" });
    expect(summer.ok && summer.update.startsAt).toBe("2026-07-11T02:00:00.000Z");
  });
  it("accepts exactly the maximum length of every text field", () => {
    const result = clean({
      description: rep("d", EVENT_DESCRIPTION_MAX),
      venueName: rep("v", EVENT_VENUE_NAME_MAX),
      address: rep("a", EVENT_ADDRESS_MAX),
      category: rep("c", EVENT_CATEGORY_MAX),
      city: rep("y", EVENT_CITY_MAX),
    });
    expect(result.ok).toBe(true);
  });
});

describe("cleanEventEditForm: refused values", () => {
  const cases: [string, EventEditFormInput, EventEditFormError][] = [
    ["a missing title", { title: undefined }, "title_invalid"],
    ["a title that is not text", { title: 5 }, "title_invalid"],
    ["a blank title", { title: "  \t " }, "title_invalid"],
    ["a one-character title", { title: "a" }, "title_invalid"],
    ["a 141-character title", { title: rep("t", 141) }, "title_invalid"],
    ["a 5001-character description", { description: rep("d", EVENT_DESCRIPTION_MAX + 1) }, "description_too_long"],
    ["an empty timezone (it is not defaulted on edit)", { timezone: "" }, "timezone_invalid"],
    ["a missing timezone", { timezone: undefined }, "timezone_invalid"],
    ["an offset as timezone", { timezone: "+03:00" }, "timezone_invalid"],
    ["an abbreviation as timezone", { timezone: "EST" }, "timezone_invalid"],
    ["a timezone with no area", { timezone: "Nowhere" }, "timezone_invalid"],
    ["an empty start", { startsAt: "" }, "starts_invalid"],
    ["a missing start", { startsAt: undefined }, "starts_invalid"],
    ["a start that is not a date", { startsAt: "tomorrow night" }, "starts_invalid"],
    ["a start on a day that does not exist", { startsAt: "2026-02-30T10:00" }, "starts_invalid"],
    ["a start in year 20266", { startsAt: "20266-12-05T22:00" }, "starts_invalid"],
    ["a start before the year 2000", { startsAt: "1999-12-31T22:00" }, "starts_invalid"],
    ["a start after the year 2100", { startsAt: "2101-01-01T10:00", endsAt: "2101-01-01T12:00" }, "starts_invalid"],
    ["an empty end", { endsAt: "" }, "ends_invalid"],
    ["an end that is not a date", { endsAt: "later" }, "ends_invalid"],
    ["a start in the hour the clocks skip", { startsAt: "2027-03-14T02:30", endsAt: "2027-03-14T05:00" }, "starts_not_exist"],
    ["an end in the hour the clocks skip", { startsAt: "2027-03-14T00:00", endsAt: "2027-03-14T02:30" }, "ends_not_exist"],
    ["an end equal to the start", { endsAt: "2026-12-05T22:00" }, "dates_invalid"],
    ["an end before the start", { endsAt: "2026-12-05T21:00" }, "dates_invalid"],
    ["a 121-character venue name", { venueName: rep("v", EVENT_VENUE_NAME_MAX + 1) }, "venue_name_too_long"],
    ["a 201-character address", { address: rep("a", EVENT_ADDRESS_MAX + 1) }, "address_too_long"],
    ["a 501-character map link", { mapUrl: `https://example.com/${rep("a", 481)}` }, "map_url_too_long"],
    ["a map link that is not https", { mapUrl: "http://example.com" }, "map_url_invalid"],
    ["a map link with a user part", { mapUrl: "https://user@example.com" }, "map_url_invalid"],
    ["a 61-character category", { category: rep("c", EVENT_CATEGORY_MAX + 1) }, "category_too_long"],
    ["an 81-character city", { city: rep("y", EVENT_CITY_MAX + 1) }, "city_too_long"],
  ];
  it.each(cases)("refuses %s", (_name, over, expected) => {
    expect(errorOf(over)).toBe(expected);
  });
  it("returns no update at all when something is refused (nothing is cut short)", () => {
    expect(clean({ venueName: rep("v", EVENT_VENUE_NAME_MAX + 1) })).toEqual({ ok: false, error: "venue_name_too_long" });
  });
  it("refuses an empty form with the first field's error", () => {
    expect(cleanEventEditForm({})).toEqual({ ok: false, error: "title_invalid" });
  });
});

describe("cleanEventEditForm: which problem is reported first", () => {
  const tooLong = (n: number) => rep("x", n);
  const pairs: [string, EventEditFormInput, EventEditFormError][] = [
    ["title before description", { title: "a", description: tooLong(5001) }, "title_invalid"],
    ["description before timezone", { description: tooLong(5001), timezone: "Nowhere" }, "description_too_long"],
    ["timezone before start", { timezone: "Nowhere", startsAt: "x" }, "timezone_invalid"],
    ["start before end", { startsAt: "x", endsAt: "x" }, "starts_invalid"],
    ["a skipped start before a bad end", { startsAt: "2027-03-14T02:30", endsAt: "x" }, "starts_not_exist"],
    ["end before venue", { endsAt: "x", venueName: tooLong(121) }, "ends_invalid"],
    ["dates before venue", { endsAt: "2026-12-05T21:00", venueName: tooLong(121) }, "dates_invalid"],
    ["venue before address", { venueName: tooLong(121), address: tooLong(201) }, "venue_name_too_long"],
    ["address before map link", { address: tooLong(201), mapUrl: "http://x.example" }, "address_too_long"],
    ["map link before category", { mapUrl: "http://x.example", category: tooLong(61) }, "map_url_invalid"],
    ["category before city", { category: tooLong(61), city: tooLong(81) }, "category_too_long"],
  ];
  it.each(pairs)("%s", (_name, over, expected) => {
    expect(errorOf(over)).toBe(expected);
  });
});

describe("eventEditFormValues", () => {
  const source = (over: Partial<EventEditSource> = {}): EventEditSource => ({
    title: "Noche de Cumbia",
    description: null,
    starts_at: "2026-12-06T03:00:00+00:00",
    ends_at: "2026-12-06T09:00:00Z",
    timezone: "America/New_York",
    venue_name: null,
    address: null,
    map_url: null,
    category: null,
    city: null,
    ...over,
  });
  it("shows null as empty and the dates in the event's own timezone", () => {
    expect(eventEditFormValues(source())).toEqual({
      title: "Noche de Cumbia",
      description: "",
      startsAt: "2026-12-05T22:00",
      endsAt: "2026-12-06T04:00",
      timezone: "America/New_York",
      venueName: "",
      address: "",
      mapUrl: "",
      category: "",
      city: "",
    });
  });
  it("shows the same instants differently in another timezone", () => {
    expect(eventEditFormValues(source({ timezone: "UTC" })).startsAt).toBe("2026-12-06T03:00");
  });
  it("shows an unconvertible date as empty instead of a wrong time", () => {
    expect(eventEditFormValues(source({ starts_at: "not a date" })).startsAt).toBe("");
  });
  it("shows a stored timezone the app would refuse as it is, and the form then refuses it", () => {
    const values = eventEditFormValues(source({ timezone: "EST" }));
    expect(values.timezone).toBe("EST");
    expect(cleanEventEditForm(values)).toEqual({ ok: false, error: "timezone_invalid" });
  });
  it("round-trips: saving an untouched form gives back the same row", () => {
    const row = source({
      description: "Doors 22:00\n\nDJ set 00:00",
      venue_name: "Club Nova",
      address: "Av. Mariscal López 1234",
      map_url: "https://maps.app.goo.gl/AbC123",
      category: "Nightlife",
      city: "Asunción",
    });
    for (const timezone of ["America/New_York", "UTC", "Asia/Kolkata", "Pacific/Auckland"]) {
      const result = cleanEventEditForm(eventEditFormValues({ ...row, timezone }));
      expect(result.ok && result.update.startsAt).toBe("2026-12-06T03:00:00.000Z");
      expect(result.ok && result.update.endsAt).toBe("2026-12-06T09:00:00.000Z");
      expect(result.ok && result.update.timezone).toBe(timezone);
      expect(result.ok && result.update.description).toBe(row.description);
      expect(result.ok && result.update.mapUrl).toBe(row.map_url);
    }
  });
  it("known limit: the second pass of a repeated hour comes back as the first", () => {
    // 06:30 UTC on 2026-11-01 is 01:30 EST, the SECOND time New York shows 01:30.
    const values = eventEditFormValues(source({ starts_at: "2026-11-01T06:30:00Z", ends_at: "2026-11-01T09:00:00Z" }));
    expect(values.startsAt).toBe("2026-11-01T01:30");
    const result = cleanEventEditForm(values);
    expect(result.ok && result.update.startsAt).toBe("2026-11-01T05:30:00.000Z"); // one hour earlier
  });
});

describe("mapEventUpdateError", () => {
  const messages: [string, EventUpdateError][] = [
    ["event_locked", "event_locked"],
    ["title_invalid", "title_invalid"],
    ["description_too_long", "description_too_long"],
    ["timezone_invalid", "timezone_invalid"],
    ["dates_invalid", "dates_invalid"],
    ["venue_name_too_long", "venue_name_too_long"],
    ["address_too_long", "address_too_long"],
    ["map_url_too_long", "map_url_too_long"],
    ["map_url_invalid", "map_url_invalid"],
    ["category_too_long", "category_too_long"],
    ["city_too_long", "city_too_long"],
    ["event_not_found", "not_found"],
    ["not allowed", "not_allowed"],
    ["not authenticated", "not_allowed"],
  ];
  it.each(messages)("maps the message %s", (message, expected) => {
    expect(mapEventUpdateError({ message })).toBe(expected);
  });
  it("maps by SQLSTATE when the message says nothing", () => {
    expect(mapEventUpdateError({ message: "permission denied for table events", code: "42501" })).toBe("not_allowed");
    expect(mapEventUpdateError({ message: "", code: "28000" })).toBe("not_allowed");
    expect(mapEventUpdateError({ code: "P0002" })).toBe("not_found");
  });
  it("maps the table's own checks when the function's were skipped", () => {
    expect(mapEventUpdateError({ message: 'new row violates check constraint "events_title_check"' })).toBe("title_invalid");
    expect(mapEventUpdateError({ message: 'new row violates check constraint "events_check"' })).toBe("dates_invalid");
  });
  it("does not mistake the other table check (events_check1) for the dates check", () => {
    expect(mapEventUpdateError({ message: 'new row violates check constraint "events_check1"' })).toBe("generic");
  });
  it("answers generic for anything else", () => {
    expect(mapEventUpdateError({ message: "something broke", code: "XX000" })).toBe("generic");
    expect(mapEventUpdateError({ message: null })).toBe("generic");
    expect(mapEventUpdateError({})).toBe("generic");
  });
});

describe("eventUpdateErrorField", () => {
  const FORM_ERRORS: EventEditFormError[] = [
    "title_invalid", "description_too_long", "timezone_invalid", "starts_invalid", "ends_invalid",
    "starts_not_exist", "ends_not_exist", "dates_invalid", "venue_name_too_long", "address_too_long",
    "map_url_too_long", "map_url_invalid", "category_too_long", "city_too_long",
  ];
  const WHOLE_FORM: EventUpdateError[] = ["event_locked", "not_allowed", "not_found", "generic"];
  it("points every form error at a field", () => {
    for (const error of FORM_ERRORS) expect(eventUpdateErrorField(error) === null).toBe(false);
  });
  it("points the whole-form errors at no field", () => {
    for (const error of WHOLE_FORM) expect(eventUpdateErrorField(error)).toBeNull();
  });
  it.each([
    ["title_invalid", "title"],
    ["description_too_long", "description"],
    ["starts_invalid", "starts"],
    ["starts_not_exist", "starts"],
    ["ends_invalid", "ends"],
    ["ends_not_exist", "ends"],
    ["dates_invalid", "ends"],
    ["timezone_invalid", "timezone"],
    ["venue_name_too_long", "venue_name"],
    ["address_too_long", "address"],
    ["map_url_too_long", "map_url"],
    ["map_url_invalid", "map_url"],
    ["category_too_long", "category"],
    ["city_too_long", "city"],
  ])("puts %s under %s", (error, field) => {
    expect(eventUpdateErrorField(error as EventUpdateError)).toBe(field);
  });
  it("covers every error the form can produce with a database message that maps back to it", () => {
    // The database-raised ones (everything except the starts_/ends_ pair) survive a round trip.
    for (const error of FORM_ERRORS) {
      if (error.startsWith("starts_") || error.startsWith("ends_")) continue;
      expect(mapEventUpdateError({ message: error })).toBe(error);
    }
  });
});
