import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { utcToZonedLocal } from "./events";
import {
  MOVE_DIRECTIONS,
  PERK_LABEL_MAX,
  PER_ORDER_MIN,
  TICKET_VISIBILITIES,
  cleanPerOrder,
  cleanPerkLabel,
  cleanSaleWindow,
  cleanTicketTypeOptionsForm,
  formatSaleInstant,
  mapTicketTypeOptionsError,
  parseMoveDirection,
  parseTicketVisibility,
  saleWindowState,
  ticketTypeOptionsErrorField,
  ticketTypeOptionsFormValues,
  ticketTypeOptionsFromRow,
  toMoveTicketTypeCall,
  toSetTicketTypeActiveCall,
  toSetTicketTypeOptionsCall,
  type TicketTypeOptionsError,
  type TicketTypeOptionsValues,
  type TicketTypeOptionsView,
} from "./ticket-type-options";
import { TICKET_QUANTITY_MAX } from "./ticket-types";

const NY = "America/New_York";
const ASU = "America/Asuncion";

describe("limits and visibility", () => {
  it("has the plan's limits and the enum's words", () => {
    expect(PERK_LABEL_MAX).toBe(40);
    expect(PER_ORDER_MIN).toBe(1);
    expect([...TICKET_VISIBILITIES]).toEqual(["public", "link_only", "rrpp_only"]);
  });

  it("parses only the exact words (fails closed)", () => {
    expect(parseTicketVisibility("public")).toBe("public");
    expect(parseTicketVisibility("link_only")).toBe("link_only");
    expect(parseTicketVisibility("rrpp_only")).toBe("rrpp_only");
    for (const bad of ["Public", " public", "link-only", "", "private", null, undefined, 1, true, {}]) {
      expect(parseTicketVisibility(bad)).toBeNull();
    }
  });
});

describe("cleanSaleWindow", () => {
  it("empty on both sides is no limit, with or without a zone", () => {
    expect(cleanSaleWindow("", "", NY)).toEqual({ ok: true, startsAt: null, endsAt: null });
    expect(cleanSaleWindow(undefined, null, "not a zone")).toEqual({ ok: true, startsAt: null, endsAt: null });
    expect(cleanSaleWindow("   ", "  ", undefined)).toEqual({ ok: true, startsAt: null, endsAt: null });
  });

  it("either side may be alone", () => {
    expect(cleanSaleWindow("2027-07-15T20:00", "", NY)).toEqual({
      ok: true,
      startsAt: "2027-07-16T00:00:00.000Z",
      endsAt: null,
    });
    expect(cleanSaleWindow("", "2027-07-15T20:00", NY)).toEqual({
      ok: true,
      startsAt: null,
      endsAt: "2027-07-16T00:00:00.000Z",
    });
  });

  it("reads the times in the given zone (daylight saving both ways)", () => {
    expect(cleanSaleWindow("2027-01-15T20:00", "2027-07-15T20:00", NY)).toEqual({
      ok: true,
      startsAt: "2027-01-16T01:00:00.000Z",
      endsAt: "2027-07-16T00:00:00.000Z",
    });
  });

  it("round-trips through utcToZonedLocal in New York and Asuncion", () => {
    for (const zone of [NY, ASU]) {
      const r = cleanSaleWindow("2027-03-10T09:30", "2027-09-20T23:15", zone);
      expect(r.ok).toBe(true);
      if (r.ok && r.startsAt && r.endsAt) {
        expect(utcToZonedLocal(r.startsAt, zone)).toBe("2027-03-10T09:30");
        expect(utcToZonedLocal(r.endsAt, zone)).toBe("2027-09-20T23:15");
      }
    }
  });

  it("refuses a time inside the skipped hour, under its own field", () => {
    expect(cleanSaleWindow("2027-03-14T02:30", "", NY)).toEqual({ ok: false, field: "saleStartsAt", reason: "not_exist" });
    expect(cleanSaleWindow("", "2027-03-14T02:30", NY)).toEqual({ ok: false, field: "saleEndsAt", reason: "not_exist" });
  });

  it("takes the first instant of a repeated hour", () => {
    expect(cleanSaleWindow("2026-11-01T01:30", "", NY)).toEqual({
      ok: true,
      startsAt: "2026-11-01T05:30:00.000Z",
      endsAt: null,
    });
  });

  it("refuses unreadable text, under its own field", () => {
    for (const bad of ["banana", "2027-07-15", "2027-07-15 20:00", "20266-01-01T10:00", "2027-02-30T10:00", 5, true]) {
      expect(cleanSaleWindow(bad, "", NY)).toEqual({ ok: false, field: "saleStartsAt", reason: "unreadable" });
      expect(cleanSaleWindow("", bad, NY)).toEqual({ ok: false, field: "saleEndsAt", reason: "unreadable" });
    }
  });

  it("refuses an unknown zone only when a time is typed, under the first typed field", () => {
    expect(cleanSaleWindow("2027-07-15T20:00", "", "Mars/Base")).toEqual({ ok: false, field: "saleStartsAt", reason: "timezone" });
    expect(cleanSaleWindow("", "2027-07-15T20:00", "Mars/Base")).toEqual({ ok: false, field: "saleEndsAt", reason: "timezone" });
    expect(cleanSaleWindow("2027-07-15T20:00", "2027-07-16T20:00", "+03:00")).toEqual({ ok: false, field: "saleStartsAt", reason: "timezone" });
    expect(cleanSaleWindow("2027-07-15T20:00", "", undefined)).toEqual({ ok: false, field: "saleStartsAt", reason: "timezone" });
  });

  it("the end must be after the start: equal and before are refused under the end", () => {
    expect(cleanSaleWindow("2027-07-15T20:00", "2027-07-15T20:00", NY)).toEqual({ ok: false, field: "saleEndsAt", reason: "order" });
    expect(cleanSaleWindow("2027-07-15T20:00", "2027-07-15T19:59", NY)).toEqual({ ok: false, field: "saleEndsAt", reason: "order" });
    expect(cleanSaleWindow("2027-07-15T20:00", "2027-07-15T20:01", NY).ok).toBe(true);
  });

  it("does not need the window to end before anything else, and a past window is fine", () => {
    expect(cleanSaleWindow("2001-01-01T00:00", "2001-01-02T00:00", NY).ok).toBe(true);
    expect(cleanSaleWindow("2099-01-01T00:00", "2100-01-02T00:00", NY).ok).toBe(true);
  });

  it("the first problem wins: start before end before order", () => {
    expect(cleanSaleWindow("banana", "also bad", NY)).toEqual({ ok: false, field: "saleStartsAt", reason: "unreadable" });
    expect(cleanSaleWindow("2027-07-15T20:00", "banana", NY)).toEqual({ ok: false, field: "saleEndsAt", reason: "unreadable" });
  });
});

describe("cleanPerOrder", () => {
  it("empty min means 1 and empty max means no limit", () => {
    for (const empty of ["", "  ", null, undefined]) {
      expect(cleanPerOrder(empty, empty)).toEqual({ ok: true, min: 1, max: null });
    }
  });

  it("takes whole numbers from text or numbers", () => {
    expect(cleanPerOrder("2", "10")).toEqual({ ok: true, min: 2, max: 10 });
    expect(cleanPerOrder(3, 3)).toEqual({ ok: true, min: 3, max: 3 });
    expect(cleanPerOrder(" 4 ", "")).toEqual({ ok: true, min: 4, max: null });
    expect(cleanPerOrder("", "5")).toEqual({ ok: true, min: 1, max: 5 });
  });

  it("refuses min that is not a whole number from 1 to the limit", () => {
    for (const bad of ["0", "-1", "1.5", "1.000", "1,000", "abc", "1e3", 0, 1.5, true, {}, TICKET_QUANTITY_MAX + 1]) {
      expect(cleanPerOrder(bad, "")).toEqual({ ok: false, error: "min_per_order_invalid" });
    }
    expect(cleanPerOrder(TICKET_QUANTITY_MAX, "").ok).toBe(true);
  });

  it("refuses max that is not a whole number, is below min, or is over the limit", () => {
    for (const bad of ["0", "-1", "1.000", "x", false, TICKET_QUANTITY_MAX + 1]) {
      expect(cleanPerOrder("1", bad)).toEqual({ ok: false, error: "max_per_order_invalid" });
    }
    expect(cleanPerOrder("5", "4")).toEqual({ ok: false, error: "max_per_order_invalid" });
    expect(cleanPerOrder("5", "5")).toEqual({ ok: true, min: 5, max: 5 });
    expect(cleanPerOrder("", "1")).toEqual({ ok: true, min: 1, max: 1 });
    expect(cleanPerOrder("1", TICKET_QUANTITY_MAX)).toEqual({ ok: true, min: 1, max: TICKET_QUANTITY_MAX });
  });

  it("a bad min wins over a bad max", () => {
    expect(cleanPerOrder("0", "bad")).toEqual({ ok: false, error: "min_per_order_invalid" });
  });
});

describe("cleanPerkLabel", () => {
  it("empty or missing is none", () => {
    for (const empty of ["", "   ", null, undefined]) {
      expect(cleanPerkLabel(empty)).toEqual({ ok: true, value: null });
    }
  });

  it("trims and collapses whitespace", () => {
    expect(cleanPerkLabel("  Open   bar \n")).toEqual({ ok: true, value: "Open bar" });
  });

  it("accepts 40 characters and refuses 41, never cutting", () => {
    expect(cleanPerkLabel("a".repeat(40))).toEqual({ ok: true, value: "a".repeat(40) });
    expect(cleanPerkLabel("a".repeat(41))).toEqual({ ok: false });
  });

  it("counts an emoji as one character", () => {
    expect(cleanPerkLabel("🎉".repeat(40))).toEqual({ ok: true, value: "🎉".repeat(40) });
    expect(cleanPerkLabel("🎉".repeat(41))).toEqual({ ok: false });
  });
});

describe("cleanTicketTypeOptionsForm", () => {
  const good = {
    saleStartsAt: "2027-07-15T20:00",
    saleEndsAt: "2027-07-20T20:00",
    minPerOrder: "2",
    maxPerOrder: "8",
    visibility: "link_only",
    perkLabel: " VIP ",
  };

  it("returns the cleaned values", () => {
    expect(cleanTicketTypeOptionsForm(good, NY)).toEqual({
      ok: true,
      options: {
        saleStartsAt: "2027-07-16T00:00:00.000Z",
        saleEndsAt: "2027-07-21T00:00:00.000Z",
        minPerOrder: 2,
        maxPerOrder: 8,
        visibility: "link_only",
        perkLabel: "VIP",
      },
    });
  });

  it("an all-defaults form is valid: no window, min 1, no max, public, no label", () => {
    expect(cleanTicketTypeOptionsForm({ visibility: "public" }, NY)).toEqual({
      ok: true,
      options: {
        saleStartsAt: null,
        saleEndsAt: null,
        minPerOrder: 1,
        maxPerOrder: null,
        visibility: "public",
        perkLabel: null,
      },
    });
  });

  it("a missing visibility is refused, never guessed", () => {
    expect(cleanTicketTypeOptionsForm({}, NY)).toEqual({ ok: false, error: "visibility_invalid", field: "visibility" });
    expect(cleanTicketTypeOptionsForm({ visibility: "everyone" }, NY)).toEqual({ ok: false, error: "visibility_invalid", field: "visibility" });
  });

  it("names the error and the field of each problem", () => {
    expect(cleanTicketTypeOptionsForm({ ...good, saleStartsAt: "banana" }, NY)).toEqual({
      ok: false, error: "sale_window_invalid", field: "saleStartsAt", reason: "unreadable",
    });
    expect(cleanTicketTypeOptionsForm({ ...good, saleEndsAt: "2027-07-15T19:00" }, NY)).toEqual({
      ok: false, error: "sale_window_invalid", field: "saleEndsAt", reason: "order",
    });
    expect(cleanTicketTypeOptionsForm({ ...good, saleStartsAt: "2027-03-14T02:30" }, NY)).toEqual({
      ok: false, error: "sale_window_invalid", field: "saleStartsAt", reason: "not_exist",
    });
    expect(cleanTicketTypeOptionsForm({ ...good, minPerOrder: "0" }, NY)).toEqual({
      ok: false, error: "min_per_order_invalid", field: "minPerOrder",
    });
    expect(cleanTicketTypeOptionsForm({ ...good, maxPerOrder: "1" }, NY)).toEqual({
      ok: false, error: "max_per_order_invalid", field: "maxPerOrder",
    });
    expect(cleanTicketTypeOptionsForm({ ...good, perkLabel: "x".repeat(41) }, NY)).toEqual({
      ok: false, error: "perk_label_invalid", field: "perkLabel",
    });
  });

  it("reports the first problem in form order when several fields are wrong", () => {
    const allBad = { saleStartsAt: "x", saleEndsAt: "y", minPerOrder: "0", maxPerOrder: "z", visibility: "no", perkLabel: "x".repeat(99) };
    const order: string[] = [];
    let input: Record<string, unknown> = { ...allBad };
    const drop = (key: string, value: unknown) => { input = { ...input, [key]: value }; };
    for (let i = 0; i < 5; i++) {
      const r = cleanTicketTypeOptionsForm(input, NY);
      if (r.ok) break;
      order.push(r.error);
      if (r.error === "sale_window_invalid") { drop("saleStartsAt", ""); drop("saleEndsAt", ""); }
      if (r.error === "min_per_order_invalid") drop("minPerOrder", "");
      if (r.error === "max_per_order_invalid") drop("maxPerOrder", "");
      if (r.error === "visibility_invalid") drop("visibility", "public");
    }
    expect(order).toEqual(["sale_window_invalid", "min_per_order_invalid", "max_per_order_invalid", "visibility_invalid", "perk_label_invalid"]);
  });

  it("does not compare min or max with the quantity (no quantity is even an input)", () => {
    const r = cleanTicketTypeOptionsForm({ ...good, minPerOrder: "99999", maxPerOrder: String(TICKET_QUANTITY_MAX) }, NY);
    expect(r.ok).toBe(true);
  });

  it("an unknown event zone refuses a typed window but not an empty one", () => {
    expect(cleanTicketTypeOptionsForm(good, "Mars/Base")).toEqual({
      ok: false, error: "sale_window_invalid", field: "saleStartsAt", reason: "timezone",
    });
    expect(cleanTicketTypeOptionsForm({ visibility: "public" }, "Mars/Base").ok).toBe(true);
  });
});

describe("ticketTypeOptionsErrorField", () => {
  it("puts each error under its input", () => {
    expect(ticketTypeOptionsErrorField("sale_window_invalid")).toBe("saleEndsAt");
    expect(ticketTypeOptionsErrorField("min_per_order_invalid")).toBe("minPerOrder");
    expect(ticketTypeOptionsErrorField("max_per_order_invalid")).toBe("maxPerOrder");
    expect(ticketTypeOptionsErrorField("visibility_invalid")).toBe("visibility");
    expect(ticketTypeOptionsErrorField("perk_label_invalid")).toBe("perkLabel");
  });

  it("leaves the others above the button", () => {
    for (const e of ["direction_invalid", "event_locked", "not_allowed", "not_found", "generic", "name_taken", "price_invalid"] as const) {
      expect(ticketTypeOptionsErrorField(e)).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------
// Part 1.2: the row, call and message side
// ---------------------------------------------------------------------------

const fullRow = {
  sale_starts_at: "2027-07-16T00:00:00+00:00",
  sale_ends_at: "2027-07-21T00:00:00+00:00",
  min_per_order: 2,
  max_per_order: 8,
  visibility: "link_only",
  perk_label: "VIP",
  is_active: false,
};

const defaultRow = {
  sale_starts_at: null,
  sale_ends_at: null,
  min_per_order: 1,
  max_per_order: null,
  visibility: "public",
  perk_label: null,
  is_active: true,
};

describe("ticketTypeOptionsFromRow", () => {
  it("reads a full row, with the instants as ISO strings in UTC", () => {
    expect(ticketTypeOptionsFromRow(fullRow)).toEqual({
      saleStartsAt: "2027-07-16T00:00:00.000Z",
      saleEndsAt: "2027-07-21T00:00:00.000Z",
      minPerOrder: 2,
      maxPerOrder: 8,
      visibility: "link_only",
      perkLabel: "VIP",
      isActive: false,
    });
  });

  it("reads the table's defaults", () => {
    expect(ticketTypeOptionsFromRow(defaultRow)).toEqual({
      saleStartsAt: null,
      saleEndsAt: null,
      minPerOrder: 1,
      maxPerOrder: null,
      visibility: "public",
      perkLabel: null,
      isActive: true,
    });
  });

  it("takes whole numbers sent as text, and one side of the window alone", () => {
    const view = ticketTypeOptionsFromRow({ ...defaultRow, min_per_order: "3", max_per_order: "9", sale_ends_at: "2027-07-21T00:00:00Z" });
    expect(view).toMatchObject({ minPerOrder: 3, maxPerOrder: 9, saleStartsAt: null, saleEndsAt: "2027-07-21T00:00:00.000Z" });
  });

  it("max equal to min is fine", () => {
    expect(ticketTypeOptionsFromRow({ ...defaultRow, min_per_order: 4, max_per_order: 4 })).not.toBeNull();
  });

  it("reads a perk label that is not text, or only blanks, as none", () => {
    for (const label of [null, undefined, "", "   ", 5, true, {}]) {
      expect(ticketTypeOptionsFromRow({ ...defaultRow, perk_label: label })?.perkLabel).toBeNull();
    }
    expect(ticketTypeOptionsFromRow({ ...defaultRow, perk_label: "Open bar" })?.perkLabel).toBe("Open bar");
  });

  it("returns null for a row it cannot read (fails closed)", () => {
    const unreadable: Record<string, unknown>[] = [
      {},
      { ...defaultRow, sale_starts_at: "banana" },
      { ...defaultRow, sale_ends_at: "" },
      { ...defaultRow, sale_starts_at: 5 },
      { ...defaultRow, sale_starts_at: undefined }, // a page that forgot to select the column
      { ...defaultRow, sale_starts_at: "2027-07-21T00:00:00Z", sale_ends_at: "2027-07-21T00:00:00Z" },
      { ...defaultRow, sale_starts_at: "2027-07-22T00:00:00Z", sale_ends_at: "2027-07-21T00:00:00Z" },
      { ...defaultRow, min_per_order: 0 },
      { ...defaultRow, min_per_order: -1 },
      { ...defaultRow, min_per_order: 1.5 },
      { ...defaultRow, min_per_order: "abc" },
      { ...defaultRow, min_per_order: null },
      { ...defaultRow, min_per_order: undefined },
      { ...defaultRow, min_per_order: 5, max_per_order: 4 },
      { ...defaultRow, max_per_order: "x" },
      { ...defaultRow, max_per_order: 2.5 },
      { ...defaultRow, max_per_order: undefined },
      { ...defaultRow, visibility: "everyone" },
      { ...defaultRow, visibility: null },
      { ...defaultRow, visibility: undefined },
      { ...defaultRow, is_active: "true" },
      { ...defaultRow, is_active: 1 },
      { ...defaultRow, is_active: null },
      { ...defaultRow, is_active: undefined },
    ];
    for (const row of unreadable) expect(ticketTypeOptionsFromRow(row)).toBeNull();
  });
});

describe("ticketTypeOptionsFormValues", () => {
  const view: TicketTypeOptionsView = {
    saleStartsAt: "2027-01-16T01:00:00.000Z",
    saleEndsAt: "2027-07-16T00:00:00.000Z",
    minPerOrder: 2,
    maxPerOrder: 8,
    visibility: "rrpp_only",
    perkLabel: "VIP",
    isActive: true,
  };

  const asValues = (v: TicketTypeOptionsView): TicketTypeOptionsValues => ({
    saleStartsAt: v.saleStartsAt,
    saleEndsAt: v.saleEndsAt,
    minPerOrder: v.minPerOrder,
    maxPerOrder: v.maxPerOrder,
    visibility: v.visibility,
    perkLabel: v.perkLabel,
  });

  it("shows the window as the clocks of the event's zone", () => {
    expect(ticketTypeOptionsFormValues(view, NY)).toEqual({
      saleStartsAt: "2027-01-15T20:00",
      saleEndsAt: "2027-07-15T20:00",
      minPerOrder: "2",
      maxPerOrder: "8",
      visibility: "rrpp_only",
      perkLabel: "VIP",
    });
    expect(ticketTypeOptionsFormValues(view, ASU)).toMatchObject({
      saleStartsAt: "2027-01-15T22:00", // Asuncion is UTC-3 all year since 2024
      saleEndsAt: "2027-07-15T21:00",
    });
  });

  it("shows no window, no max and no label as empty inputs, and min as 1", () => {
    const plain = ticketTypeOptionsFromRow(defaultRow);
    expect(plain).not.toBeNull();
    if (plain) {
      expect(ticketTypeOptionsFormValues(plain, NY)).toEqual({
        saleStartsAt: "",
        saleEndsAt: "",
        minPerOrder: "1",
        maxPerOrder: "",
        visibility: "public",
        perkLabel: "",
      });
    }
  });

  it("goes back through the cleaners of Part 1.1 unchanged, in New York and Asuncion", () => {
    const views: TicketTypeOptionsView[] = [
      view,
      { ...view, saleEndsAt: null, maxPerOrder: null, perkLabel: null, visibility: "public" },
      { ...view, saleStartsAt: null, minPerOrder: 1, visibility: "link_only" },
      { ...view, saleStartsAt: "2027-03-10T14:30:15.000Z" }, // seconds are kept, nothing is lost silently
      { ...view, saleStartsAt: null, saleEndsAt: null, maxPerOrder: 100_000, minPerOrder: 100_000 },
    ];
    for (const zone of [NY, ASU]) {
      for (const v of views) {
        const values = ticketTypeOptionsFormValues(v, zone);
        expect(values).not.toBeNull();
        if (values) {
          expect(cleanTicketTypeOptionsForm(values, zone)).toEqual({ ok: true, options: asValues(v) });
        }
      }
    }
  });

  it("goes back unchanged for a row read from the database too", () => {
    const fromDb = ticketTypeOptionsFromRow(fullRow);
    expect(fromDb).not.toBeNull();
    if (fromDb) {
      const values = ticketTypeOptionsFormValues(fromDb, ASU);
      expect(values).not.toBeNull();
      if (values) expect(cleanTicketTypeOptionsForm(values, ASU)).toEqual({ ok: true, options: asValues(fromDb) });
    }
  });

  it("is null when a stored instant cannot be shown in the zone, so a Save never wipes the window", () => {
    for (const bad of ["Mars/Base", "+03:00", "", null, undefined, 5]) {
      expect(ticketTypeOptionsFormValues(view, bad)).toBeNull();
      expect(ticketTypeOptionsFormValues({ ...view, saleEndsAt: null }, bad)).toBeNull();
      expect(ticketTypeOptionsFormValues({ ...view, saleStartsAt: null }, bad)).toBeNull();
    }
  });

  it("does not need the zone when there is no window", () => {
    const noWindow = { ...view, saleStartsAt: null, saleEndsAt: null };
    expect(ticketTypeOptionsFormValues(noWindow, "Mars/Base")).toMatchObject({ saleStartsAt: "", saleEndsAt: "" });
  });

  it("known limit: the second pass of a repeated hour is shown, and saved back, as the first (an hour earlier)", () => {
    // New York, 2026-11-01: the clocks go back from 02:00 EDT to 01:00 EST, so 01:30 happens twice.
    const secondPass: TicketTypeOptionsView = { ...view, saleStartsAt: "2026-11-01T06:30:00.000Z", saleEndsAt: null };
    const values = ticketTypeOptionsFormValues(secondPass, NY);
    expect(values?.saleStartsAt).toBe("2026-11-01T01:30");
    if (values) {
      const back = cleanTicketTypeOptionsForm(values, NY);
      expect(back.ok && back.options.saleStartsAt).toBe("2026-11-01T05:30:00.000Z");
    }
  });
});

describe("saleWindowState", () => {
  const start = "2027-07-16T00:00:00.000Z";
  const end = "2027-07-21T00:00:00.000Z";
  const at = (iso: string, deltaMs = 0) => new Date(Date.parse(iso) + deltaMs);

  it("is not_started before the start, on_sale inside, ended after the end", () => {
    expect(saleWindowState(start, end, at(start, -86_400_000))).toBe("not_started");
    expect(saleWindowState(start, end, at(start, 86_400_000))).toBe("on_sale");
    expect(saleWindowState(start, end, at(end, 86_400_000))).toBe("ended");
  });

  it("the start counts and the end does not (both edges, to the millisecond)", () => {
    expect(saleWindowState(start, end, at(start, -1))).toBe("not_started");
    expect(saleWindowState(start, end, at(start))).toBe("on_sale");
    expect(saleWindowState(start, end, at(end, -1))).toBe("on_sale");
    expect(saleWindowState(start, end, at(end))).toBe("ended");
  });

  it("works with either side empty, and with both", () => {
    expect(saleWindowState(null, end, at(end, -1))).toBe("on_sale");
    expect(saleWindowState(null, end, at(end))).toBe("ended");
    expect(saleWindowState(undefined, end, "2001-01-01T00:00:00Z")).toBe("on_sale");
    expect(saleWindowState(start, null, at(start, -1))).toBe("not_started");
    expect(saleWindowState(start, undefined, at(start))).toBe("on_sale");
    expect(saleWindowState(start, null, "2099-01-01T00:00:00Z")).toBe("on_sale");
    expect(saleWindowState(null, null, "2027-01-01T00:00:00Z")).toBe("on_sale");
    expect(saleWindowState(undefined, undefined, new Date(0))).toBe("on_sale");
  });

  it("takes Dates and ISO strings, mixed", () => {
    expect(saleWindowState(new Date(start), new Date(end), new Date(at(start, 1)))).toBe("on_sale");
    expect(saleWindowState(new Date(start), end, at(end).toISOString())).toBe("ended");
    expect(saleWindowState(start, new Date(end), "2027-07-16T00:00:00+00:00")).toBe("on_sale");
    expect(saleWindowState("2027-07-15T20:00:00-04:00", end, at(start, -1))).toBe("not_started");
  });

  it("answers null when anything is unreadable (cannot tell, never a guess)", () => {
    const now = at(start, 1);
    for (const bad of ["banana", "", 5, true, {}, new Date(NaN)]) {
      expect(saleWindowState(bad, end, now)).toBeNull();
      expect(saleWindowState(start, bad, now)).toBeNull();
    }
    for (const bad of ["banana", "", null, undefined, 5, new Date(NaN)]) {
      expect(saleWindowState(start, end, bad)).toBeNull();
      expect(saleWindowState(null, null, bad)).toBeNull();
    }
  });
});

describe("formatSaleInstant", () => {
  const iso = "2027-07-16T00:00:00.000Z"; // 20:00 on 15 July in New York (EDT)

  it("shows the clock of the event's zone, in English", () => {
    const text = formatSaleInstant(iso, NY, "en");
    expect(text).not.toBeNull();
    expect(text).toContain("Thu");
    expect(text).toContain("Jul");
    expect(text).toContain("15");
    expect(text).toContain("2027");
    expect(text).toMatch(/8:00\s?PM/);
    expect(text).toContain("EDT");
  });

  it("shows the same instant in Spanish, on a 24-hour clock", () => {
    const text = formatSaleInstant(iso, NY, "es");
    expect(text).not.toBeNull();
    expect(text).toContain("20:00");
    expect(text).toContain("2027");
    expect(text).toMatch(/jul/i);
    expect(text).not.toBe(formatSaleInstant(iso, NY, "en"));
  });

  it("follows the zone: the same instant reads another clock time in Asuncion", () => {
    expect(formatSaleInstant(iso, ASU, "es")).toContain("21:00"); // UTC-3
    expect(formatSaleInstant(iso, NY, "es")).not.toBe(formatSaleInstant(iso, ASU, "es"));
  });

  it("takes a Date and the database's own text, and defaults to the site's locale", () => {
    expect(formatSaleInstant(new Date(iso), NY, "en")).toBe(formatSaleInstant(iso, NY, "en"));
    expect(formatSaleInstant("2027-07-16T00:00:00+00:00", NY, "en")).toBe(formatSaleInstant(iso, NY, "en"));
    expect(formatSaleInstant(iso, NY)).toBe(formatSaleInstant(iso, NY, "es-PY"));
  });

  it("is null for an unreadable instant, an unknown zone or a bad language tag", () => {
    for (const bad of ["banana", "", null, undefined, 5, new Date(NaN)]) {
      expect(formatSaleInstant(bad, NY, "en")).toBeNull();
    }
    for (const bad of ["Mars/Base", "+03:00", "", null, undefined]) {
      expect(formatSaleInstant(iso, bad, "en")).toBeNull();
    }
    expect(formatSaleInstant(iso, NY, "not a language tag!!")).toBeNull();
  });
});

describe("the call builders", () => {
  const options: TicketTypeOptionsValues = {
    saleStartsAt: "2027-07-16T00:00:00.000Z",
    saleEndsAt: null,
    minPerOrder: 2,
    maxPerOrder: null,
    visibility: "rrpp_only",
    perkLabel: "VIP",
  };

  it("toSetTicketTypeOptionsCall always sends all six values, with the names of the function", () => {
    expect(toSetTicketTypeOptionsCall("tt-1", options)).toEqual({
      p_ticket_type: "tt-1",
      p_sale_starts_at: "2027-07-16T00:00:00.000Z",
      p_sale_ends_at: null,
      p_min_per_order: 2,
      p_max_per_order: null,
      p_visibility: "rrpp_only",
      p_perk_label: "VIP",
    });
    expect(Object.keys(toSetTicketTypeOptionsCall("tt-1", options))).toHaveLength(7);
  });

  it("sends nulls as nulls, never leaves a key out", () => {
    const call = toSetTicketTypeOptionsCall("tt-1", {
      saleStartsAt: null, saleEndsAt: null, minPerOrder: 1, maxPerOrder: null, visibility: "public", perkLabel: null,
    });
    expect(call).toEqual({
      p_ticket_type: "tt-1", p_sale_starts_at: null, p_sale_ends_at: null, p_min_per_order: 1,
      p_max_per_order: null, p_visibility: "public", p_perk_label: null,
    });
    expect("p_sale_starts_at" in call && "p_max_per_order" in call && "p_perk_label" in call).toBe(true);
  });

  it("toSetTicketTypeActiveCall: hide is false, show is true", () => {
    expect(toSetTicketTypeActiveCall("tt-1", false)).toEqual({ p_ticket_type: "tt-1", p_is_active: false });
    expect(toSetTicketTypeActiveCall("tt-1", true)).toEqual({ p_ticket_type: "tt-1", p_is_active: true });
  });

  it("toMoveTicketTypeCall sends the direction and nothing else (never a position)", () => {
    expect(toMoveTicketTypeCall("tt-1", "up")).toEqual({ p_ticket_type: "tt-1", p_direction: "up" });
    expect(toMoveTicketTypeCall("tt-1", "down")).toEqual({ p_ticket_type: "tt-1", p_direction: "down" });
  });

  it("the cleaned form feeds the builder straight", () => {
    const cleaned = cleanTicketTypeOptionsForm({ saleStartsAt: "2027-07-15T20:00", visibility: "link_only", minPerOrder: "3" }, NY);
    expect(cleaned.ok).toBe(true);
    if (cleaned.ok) {
      expect(toSetTicketTypeOptionsCall("tt-9", cleaned.options)).toEqual({
        p_ticket_type: "tt-9",
        p_sale_starts_at: "2027-07-16T00:00:00.000Z",
        p_sale_ends_at: null,
        p_min_per_order: 3,
        p_max_per_order: null,
        p_visibility: "link_only",
        p_perk_label: null,
      });
    }
  });

  it("parseMoveDirection takes the two exact words only (fails closed)", () => {
    expect([...MOVE_DIRECTIONS]).toEqual(["up", "down"]);
    expect(parseMoveDirection("up")).toBe("up");
    expect(parseMoveDirection("down")).toBe("down");
    for (const bad of ["Up", " up", "UP", "left", "", "0", "1", "-1", null, undefined, 1, true, {}, ["up"]]) {
      expect(parseMoveDirection(bad)).toBeNull();
    }
  });
});

describe("mapTicketTypeOptionsError", () => {
  // Every message of the header of ticket-type-options.ts, with the SQLSTATE it names.
  const messages: [string, string, TicketTypeOptionsError][] = [
    ["not authenticated", "28000", "not_allowed"],
    ["not allowed", "42501", "not_allowed"],
    ["event_locked", "55000", "event_locked"],
    ["sale_window_invalid", "22023", "sale_window_invalid"],
    ["min_per_order_invalid", "22023", "min_per_order_invalid"],
    ["max_per_order_invalid", "22023", "max_per_order_invalid"],
    ["visibility_invalid", "22023", "visibility_invalid"],
    ["perk_label_invalid", "22023", "perk_label_invalid"],
    ["direction_invalid", "22023", "direction_invalid"],
    ["ticket_type_not_found", "P0002", "not_found"],
    ["is_active_invalid", "22023", "generic"], // no friendly text on purpose
  ];

  it("maps every message of the header, with and without its SQLSTATE", () => {
    for (const [message, code, expected] of messages) {
      expect(mapTicketTypeOptionsError({ message, code })).toBe(expected);
      expect(mapTicketTypeOptionsError({ message })).toBe(expected);
    }
  });

  it("finds the message inside a longer text, as PostgREST sends it", () => {
    expect(mapTicketTypeOptionsError({ message: "ERROR: sale_window_invalid (end must be after start)", code: "22023" })).toBe("sale_window_invalid");
    expect(mapTicketTypeOptionsError({ message: 'function raised "perk_label_invalid"' })).toBe("perk_label_invalid");
  });

  it("maps the code alone only where the code is not shared", () => {
    expect(mapTicketTypeOptionsError({ code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeOptionsError({ code: "28000" })).toBe("not_allowed");
    expect(mapTicketTypeOptionsError({ code: "P0002" })).toBe("not_found");
    expect(mapTicketTypeOptionsError({ code: "22023" })).toBe("generic"); // six messages share it
    expect(mapTicketTypeOptionsError({ code: "55000" })).toBe("generic"); // event_locked and quantity_below_sold
  });

  it("an expired session (anon: permission denied) is not_allowed", () => {
    expect(mapTicketTypeOptionsError({ message: "permission denied for function set_ticket_type_options", code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeOptionsError({ message: "permission denied for function move_ticket_type", code: "42501" })).toBe("not_allowed");
    expect(mapTicketTypeOptionsError({ message: "permission denied for table ticket_types", code: "42501" })).toBe("not_allowed");
  });

  it("maps what the table raises on its own, in case a function is bypassed", () => {
    expect(mapTicketTypeOptionsError({
      message: 'new row for relation "ticket_types" violates check constraint "ticket_types_min_per_order_check"', code: "23514",
    })).toBe("min_per_order_invalid");
    expect(mapTicketTypeOptionsError({
      message: 'new row for relation "ticket_types" violates check constraint "ticket_types_sale_window_check"', code: "23514",
    })).toBe("sale_window_invalid");
    expect(mapTicketTypeOptionsError({
      message: 'new row for relation "ticket_types" violates check constraint "ticket_types_max_per_order_check"', code: "23514",
    })).toBe("max_per_order_invalid");
    expect(mapTicketTypeOptionsError({
      message: 'invalid input value for enum ticket_visibility: "everyone"', code: "22P02",
    })).toBe("visibility_invalid");
  });

  it("does not guess the two checks that Postgres names itself", () => {
    for (const name of ["ticket_types_check", "ticket_types_check1"]) {
      expect(mapTicketTypeOptionsError({
        message: `new row for relation "ticket_types" violates check constraint "${name}"`, code: "23514",
      })).toBe("generic");
    }
  });

  it("passes the errors it shares with the four-field form to mapTicketTypeError", () => {
    expect(mapTicketTypeOptionsError({ message: "quantity_below_sold", code: "55000" })).toBe("quantity_below_sold");
    expect(mapTicketTypeOptionsError({ message: "name_invalid", code: "22023" })).toBe("name_invalid");
    expect(mapTicketTypeOptionsError({ message: "name_taken", code: "23505" })).toBe("name_taken");
    expect(mapTicketTypeOptionsError({ message: "ticket_type_in_use", code: "23503" })).toBe("ticket_type_in_use");
    expect(mapTicketTypeOptionsError({ message: "event_not_found", code: "P0002" })).toBe("not_found");
  });

  it("an unknown error, an empty object and null fields are generic", () => {
    expect(mapTicketTypeOptionsError({ message: "something broke", code: "XX000" })).toBe("generic");
    expect(mapTicketTypeOptionsError({})).toBe("generic");
    expect(mapTicketTypeOptionsError({ message: null, code: null })).toBe("generic");
    expect(mapTicketTypeOptionsError({ message: "", code: "" })).toBe("generic");
  });

  it("the field of each mapped error is the one of Part 1.1", () => {
    expect(ticketTypeOptionsErrorField(mapTicketTypeOptionsError({ message: "max_per_order_invalid" }))).toBe("maxPerOrder");
    expect(ticketTypeOptionsErrorField(mapTicketTypeOptionsError({ message: "sale_window_invalid" }))).toBe("saleEndsAt");
    expect(ticketTypeOptionsErrorField(mapTicketTypeOptionsError({ message: "event_locked" }))).toBeNull();
  });
});

describe("the header of ticket-type-options.ts (the spec of Part 2)", () => {
  const source = readFileSync(resolve("src/lib/ticket-type-options.ts"), "utf8");
  const header = source.slice(0, source.indexOf("\nimport "));
  const list = header.slice(
    header.indexOf("being the one reported:"),
    header.indexOf("// not allowed also answers an unknown ticket type"),
  );

  it("lists the three functions with their arguments", () => {
    expect(list).toContain("set_ticket_type_options(p_ticket_type, p_sale_starts_at, p_sale_ends_at, p_min_per_order,");
    expect(list).toContain("p_max_per_order, p_visibility, p_perk_label)");
    expect(list).toContain("set_ticket_type_active(p_ticket_type, p_is_active)");
    expect(list).toContain("move_ticket_type(p_ticket_type, p_direction)");
  });

  it("lists every message the mapper knows, with its SQLSTATE", () => {
    for (const [message, code] of messages()) {
      expect(list).toContain(message);
      expect(list).toContain(`[${code}]`);
    }
  });

  it("says what the mapper does not guess", () => {
    expect(header).toContain("ticket_types_sale_window_check");
    expect(header).toContain("ticket_types_max_per_order_check");
    expect(header).toContain("p_visibility");
    expect(header).toContain("TEXT");
  });

  function messages(): [string, string][] {
    return [
      ["not authenticated", "28000"],
      ["not allowed", "42501"],
      ["event_locked", "55000"],
      ["sale_window_invalid", "22023"],
      ["min_per_order_invalid", "22023"],
      ["max_per_order_invalid", "22023"],
      ["visibility_invalid", "22023"],
      ["perk_label_invalid", "22023"],
      ["direction_invalid", "22023"],
      ["is_active_invalid", "22023"],
      ["ticket_type_not_found", "P0002"],
    ];
  }
});
