import { describe, expect, it } from "vitest";
import { formatPriceMinor } from "./ticket-types";
import {
  eventSaleState,
  formatEventWhen,
  lowestPriceMinor,
  publicEventFromRow,
  publicEventPage,
  publicPriceFromText,
  publicPriceText,
  publicTicketTypes,
  ticketTypeSaleState,
} from "./public-event";

// The clock is always passed in, so these tests never depend on the day they run.
const NOW = "2027-07-10T12:00:00.000Z";
const NY = "America/New_York";
const ASU = "America/Asuncion";

// A published event whose doors are five days after NOW.
const EVENT_ROW = {
  id: "11111111-1111-1111-1111-111111111111",
  slug: "noche-neon",
  title: "  Noche Neón  ",
  description: "  Una noche de música.\nSegunda línea.  ",
  cover_image_path: "11111111-1111-1111-1111-111111111111/cover-1.jpg",
  starts_at: "2027-07-16T00:00:00.000Z",
  ends_at: "2027-07-16T03:00:00.000Z",
  timezone: "America/Asuncion",
  venue_name: "  Casa de la Música ",
  address: "Av. Mcal. López 1234",
  map_url: "https://maps.example.com/noche-neon",
  category: "Fiesta",
  city: "Asunción",
  status: "published",
  currency: "PYG",
  max_entries_per_order: 10,
  allow_separate: true,
  allow_group: true,
  recipient_names: "optional",
  organization: { name: "  Ñandú Producciones ", slug: "nandu" },
};

const TYPE_ROW = {
  id: "22222222-2222-2222-2222-222222222222",
  name: "  General  ",
  description: "Acceso general",
  price_minor: 50_000,
  quantity: 100,
  committed: 10,
  sale_starts_at: null,
  sale_ends_at: null,
  min_per_order: 1,
  max_per_order: null,
  perk_label: null,
};

describe("publicEventFromRow", () => {
  it("reads the whole row, trimming text and keeping the description's line breaks", () => {
    expect(publicEventFromRow(EVENT_ROW)).toEqual({
      id: "11111111-1111-1111-1111-111111111111",
      slug: "noche-neon",
      title: "Noche Neón",
      description: "Una noche de música.\nSegunda línea.",
      coverImagePath: "11111111-1111-1111-1111-111111111111/cover-1.jpg",
      startsAt: "2027-07-16T00:00:00.000Z",
      endsAt: "2027-07-16T03:00:00.000Z",
      timezone: ASU,
      venueName: "Casa de la Música",
      address: "Av. Mcal. López 1234",
      mapUrl: "https://maps.example.com/noche-neon",
      category: "Fiesta",
      city: "Asunción",
      status: "published",
      currency: "PYG",
      maxEntriesPerOrder: 10,
      allowSeparate: true,
      allowGroup: true,
      recipientNames: "optional",
      organization: { name: "Ñandú Producciones", slug: "nandu" },
    });
  });

  it("accepts a Date for an instant, the way a client may hand it over", () => {
    const view = publicEventFromRow({
      ...EVENT_ROW,
      starts_at: new Date("2027-07-16T00:00:00.000Z"),
      ends_at: new Date("2027-07-16T03:00:00.000Z"),
    });
    expect(view?.startsAt).toBe("2027-07-16T00:00:00.000Z");
  });

  it("reads missing optional text as null and a blank one as null too", () => {
    const view = publicEventFromRow({
      ...EVENT_ROW,
      description: "   ",
      cover_image_path: null,
      venue_name: "",
      address: null,
      map_url: "  ",
      category: null,
      city: null,
    });
    expect(view).toMatchObject({
      description: null,
      coverImagePath: null,
      venueName: null,
      address: null,
      mapUrl: null,
      category: null,
      city: null,
    });
  });

  it("keeps the event open when the organizer block is missing or malformed: it is only a label", () => {
    expect(publicEventFromRow({ ...EVENT_ROW, organization: null })?.organization).toBeNull();
    expect(publicEventFromRow({ ...EVENT_ROW, organization: "nandu" })?.organization).toBeNull();
    expect(publicEventFromRow({ ...EVENT_ROW, organization: { name: "  ", slug: "nandu" } })?.organization).toBeNull();
    expect(publicEventFromRow({ ...EVENT_ROW, organization: { name: "Ñandú" } })?.organization).toBeNull();
  });

  it("fails closed on anything it cannot read", () => {
    const bad: Record<string, unknown> = {
      "not an object": "noche-neon",
      null: null,
      undefined: undefined,
      "no id": { ...EVENT_ROW, id: "" },
      "no slug": { ...EVENT_ROW, slug: null },
      "a slug that is not a slug": { ...EVENT_ROW, slug: "Noche Neon" },
      "a one-letter slug": { ...EVENT_ROW, slug: "ab" },
      "no title": { ...EVENT_ROW, title: "   " },
      "an unreadable start": { ...EVENT_ROW, starts_at: "el jueves" },
      "an unreadable end": { ...EVENT_ROW, ends_at: 42 },
      "an end before the start": { ...EVENT_ROW, ends_at: "2027-07-15T00:00:00.000Z" },
      "an end equal to the start": { ...EVENT_ROW, ends_at: EVENT_ROW.starts_at },
      "an unknown timezone": { ...EVENT_ROW, timezone: "Mars/Olympus" },
      "an offset instead of a timezone": { ...EVENT_ROW, timezone: "-03:00" },
      "an unknown status": { ...EVENT_ROW, status: "archived" },
      "no status": { ...EVENT_ROW, status: null },
      "a lowercase currency": { ...EVENT_ROW, currency: "pyg" },
      "a two-letter currency": { ...EVENT_ROW, currency: "PY" },
      "no max entries": { ...EVENT_ROW, max_entries_per_order: null },
      "a max of zero": { ...EVENT_ROW, max_entries_per_order: 0 },
      "a fractional max": { ...EVENT_ROW, max_entries_per_order: 2.5 },
      "no names rule": { ...EVENT_ROW, recipient_names: null },
      "an unknown names rule": { ...EVENT_ROW, recipient_names: "asked" },
      "no delivery mode at all": { ...EVENT_ROW, allow_separate: false, allow_group: false },
    };
    for (const [label, row] of Object.entries(bad)) {
      expect(publicEventFromRow(row as never), label).toBeNull();
    }
  });

  it("accepts max_entries_per_order as the text a client may send", () => {
    expect(publicEventFromRow({ ...EVENT_ROW, max_entries_per_order: "12" })?.maxEntriesPerOrder).toBe(12);
  });

  it("reads the three structure settings the checkout form draws (2.6 Part 4)", () => {
    const both = publicEventFromRow(EVENT_ROW);
    expect(both?.allowSeparate).toBe(true);
    expect(both?.allowGroup).toBe(true);
    expect(both?.recipientNames).toBe("optional");
    // A group-only event is a legal event: the picker offers what the event allows, nothing more.
    const groupOnly = publicEventFromRow({ ...EVENT_ROW, allow_separate: false, recipient_names: "required" });
    expect(groupOnly?.allowSeparate).toBe(false);
    expect(groupOnly?.allowGroup).toBe(true);
    expect(groupOnly?.recipientNames).toBe("required");
  });
});

describe("eventSaleState", () => {
  it("reads a draft as not published, which is the page's 404", () => {
    expect(eventSaleState("draft", EVENT_ROW.ends_at, NOW)).toBe("not_published");
  });

  it("reads a published event before its end as on sale", () => {
    expect(eventSaleState("published", EVENT_ROW.ends_at, NOW)).toBe("on_sale");
  });

  it("reads a published event as ended at its very end, because nothing sets that status yet", () => {
    expect(eventSaleState("published", "2027-07-10T12:00:00.000Z", NOW)).toBe("ended");
    expect(eventSaleState("published", "2027-07-10T11:59:59.999Z", NOW)).toBe("ended");
  });

  it("reads the three explicit statuses as themselves", () => {
    expect(eventSaleState("sales_closed", EVENT_ROW.ends_at, NOW)).toBe("sales_closed");
    expect(eventSaleState("ended", EVENT_ROW.ends_at, NOW)).toBe("ended");
    expect(eventSaleState("cancelled", EVENT_ROW.ends_at, NOW)).toBe("cancelled");
  });

  it("answers null when it cannot tell", () => {
    expect(eventSaleState("published", null, NOW)).toBeNull();
    expect(eventSaleState("published", "nope", NOW)).toBeNull();
    expect(eventSaleState("archived", EVENT_ROW.ends_at, NOW)).toBeNull();
    expect(eventSaleState("published", EVENT_ROW.ends_at, "now")).toBeNull();
  });

  it("reads `now` as a Date or an ISO text, and refuses a millisecond count", () => {
    // The trap this pins down: `Date.now()` is NOT a clock here, it is unreadable, and every state
    // becomes null. The public page passed `now.getTime()` once and showed "sales ended" for a live
    // event, because the closed banner is what a null falls back to. Pass a Date.
    expect(eventSaleState("published", EVENT_ROW.ends_at, new Date(NOW))).toBe("on_sale");
    expect(eventSaleState("published", EVENT_ROW.ends_at, Date.parse(NOW))).toBeNull();
  });
});

describe("ticketTypeSaleState", () => {
  const base = { saleStartsAt: null, saleEndsAt: null, remaining: 10, minPerOrder: 1 };

  it("is on sale with no window and stock", () => {
    expect(ticketTypeSaleState(base, NOW)).toBe("on_sale");
  });

  it("counts the start and not the end, as Phase 2 will", () => {
    expect(ticketTypeSaleState({ ...base, saleStartsAt: "2027-07-10T12:00:01.000Z" }, NOW)).toBe("not_started");
    expect(ticketTypeSaleState({ ...base, saleStartsAt: NOW }, NOW)).toBe("on_sale");
    expect(ticketTypeSaleState({ ...base, saleEndsAt: "2027-07-10T12:00:01.000Z" }, NOW)).toBe("on_sale");
    expect(ticketTypeSaleState({ ...base, saleEndsAt: NOW }, NOW)).toBe("ended");
  });

  it("puts the window before the stock, on purpose", () => {
    // Sold out, but the sale has not opened: the buyer is told when it opens, not that it is over.
    expect(ticketTypeSaleState({ ...base, saleStartsAt: "2027-08-01T00:00:00.000Z", remaining: 0 }, NOW)).toBe(
      "not_started",
    );
    // Sold out and the window is over: the window wins.
    expect(ticketTypeSaleState({ ...base, saleEndsAt: "2027-07-01T00:00:00.000Z", remaining: 0 }, NOW)).toBe(
      "ended",
    );
  });

  it("is sold out exactly when the remaining stock falls below the minimum", () => {
    expect(ticketTypeSaleState({ ...base, remaining: 2, minPerOrder: 2 }, NOW)).toBe("on_sale");
    expect(ticketTypeSaleState({ ...base, remaining: 1, minPerOrder: 2 }, NOW)).toBe("sold_out");
    expect(ticketTypeSaleState({ ...base, remaining: 0, minPerOrder: 1 }, NOW)).toBe("sold_out");
  });

  it("answers null when it cannot tell", () => {
    expect(ticketTypeSaleState({ ...base, remaining: -1 }, NOW)).toBeNull();
    expect(ticketTypeSaleState({ ...base, remaining: 1.5 }, NOW)).toBeNull();
    expect(ticketTypeSaleState({ ...base, minPerOrder: 0 }, NOW)).toBeNull();
    expect(ticketTypeSaleState(base, null)).toBeNull();
  });
});

describe("publicTicketTypes", () => {
  const options = { now: NOW, maxEntriesPerOrder: 10 };

  it("reads a row, in the order it was given", () => {
    const { types, unreadable } = publicTicketTypes(
      [TYPE_ROW, { ...TYPE_ROW, id: "t2", name: "VIP", price_minor: 150_000 }],
      options,
    );
    expect(unreadable).toBe(0);
    expect(types.map((t) => t.name)).toEqual(["General", "VIP"]);
    expect(types[0]).toEqual({
      id: "22222222-2222-2222-2222-222222222222",
      name: "General",
      description: "Acceso general",
      priceMinor: 50_000,
      quantity: 100,
      committed: 10,
      remaining: 90,
      saleStartsAt: null,
      saleEndsAt: null,
      minPerOrder: 1,
      maxPerOrder: null,
      perkLabel: null,
      maxSelectable: 10, // the event's cap, below the 90 remaining
      state: "on_sale",
      soldOut: false,
    });
  });

  it("counts committed as missing when the function did not send it", () => {
    const { types } = publicTicketTypes([{ ...TYPE_ROW, committed: undefined }], options);
    expect(types[0]?.committed).toBe(0);
    expect(types[0]?.remaining).toBe(100);
  });

  it("never reports a negative remaining", () => {
    const { types } = publicTicketTypes([{ ...TYPE_ROW, quantity: 5, committed: 8 }], options);
    expect(types[0]?.remaining).toBe(0);
    expect(types[0]?.soldOut).toBe(true);
  });

  it("takes the least of the type's max, the stock and the event's cap", () => {
    const at = (row: Record<string, unknown>, cap = 10) =>
      publicTicketTypes([{ ...TYPE_ROW, ...row }], { now: NOW, maxEntriesPerOrder: cap }).types[0]?.maxSelectable;

    expect(at({ max_per_order: null })).toBe(10); // the event's cap
    expect(at({ max_per_order: 4 })).toBe(4); // the type's own
    expect(at({ max_per_order: 4 }, 3)).toBe(3); // the event's cap below it
    expect(at({ max_per_order: null, quantity: 100, committed: 97 })).toBe(3); // the stock
    expect(at({ max_per_order: 20 }, 50)).toBe(20); // the type's own, below a larger cap
  });

  it("never offers a maximum below the minimum", () => {
    // Sold out, so the page shows no picker; the bound is still a range a picker could render.
    const { types } = publicTicketTypes([{ ...TYPE_ROW, quantity: 2, committed: 2, min_per_order: 3 }], options);
    expect(types[0]?.soldOut).toBe(true);
    expect(types[0]?.maxSelectable).toBe(3);
  });

  it("keeps the perk label and drops a blank one", () => {
    const { types } = publicTicketTypes(
      [{ ...TYPE_ROW, perk_label: "Open bar" }, { ...TYPE_ROW, id: "t2", perk_label: "   " }],
      options,
    );
    expect(types[0]?.perkLabel).toBe("Open bar");
    expect(types[1]?.perkLabel).toBeNull();
  });

  it("counts a row it cannot read instead of dropping it without a word", () => {
    const { types, unreadable } = publicTicketTypes(
      [
        TYPE_ROW,
        { ...TYPE_ROW, id: "" },
        { ...TYPE_ROW, name: "  " },
        { ...TYPE_ROW, price_minor: -1 },
        { ...TYPE_ROW, quantity: null },
        { ...TYPE_ROW, committed: "x" },
        { ...TYPE_ROW, min_per_order: 0 },
        { ...TYPE_ROW, sale_starts_at: "soon" },
        { ...TYPE_ROW, sale_starts_at: "2027-07-01T00:00:00.000Z", sale_ends_at: "2027-07-01T00:00:00.000Z" },
        { ...TYPE_ROW, max_per_order: 0, min_per_order: 2 },
        null,
        "General",
      ],
      options,
    );
    expect(types).toHaveLength(1);
    expect(unreadable).toBe(11);
  });

  it("reads nothing from something that is not a list", () => {
    expect(publicTicketTypes(null, options)).toEqual({ types: [], unreadable: 0 });
    expect(publicTicketTypes({}, options)).toEqual({ types: [], unreadable: 0 });
  });
});

describe("lowestPriceMinor", () => {
  it("is null when nothing is listed", () => {
    expect(lowestPriceMinor([])).toBeNull();
  });

  it("is the cheapest of the listed types, and 0 when one is free", () => {
    const { types } = publicTicketTypes(
      [
        { ...TYPE_ROW, price_minor: 150_000 },
        { ...TYPE_ROW, id: "t2", price_minor: 0 },
        { ...TYPE_ROW, id: "t3", price_minor: 50_000 },
      ],
      { now: NOW, maxEntriesPerOrder: 10 },
    );
    expect(lowestPriceMinor(types)).toBe(0);
  });
});

describe("publicPriceText", () => {
  it("says the free word for a free type", () => {
    expect(publicPriceText(0, "PYG", "Gratis")).toBe("Gratis");
  });

  it("formats any other price the way the rest of the app does", () => {
    expect(publicPriceText(50_000, "PYG", "Gratis", "es")).toBe(formatPriceMinor(50_000, "PYG", "es"));
    expect(publicPriceText(2_550, "USD", "Free", "en")).toBe(formatPriceMinor(2_550, "USD", "en"));
  });

  it("is null when the price or the currency cannot be read", () => {
    expect(publicPriceText(-1, "PYG", "Gratis")).toBeNull();
    expect(publicPriceText(50_000, "pyg", "Gratis")).toBeNull();
    expect(publicPriceText("50000", "PYG", "Gratis")).toBeNull();
  });
});

describe("publicPriceFromText", () => {
  const desde = (price: string) => `Desde ${price}`;

  it("puts 'from' before a real amount", () => {
    expect(publicPriceFromText(50_000, "PYG", "Gratis", "es", desde)).toBe(
      `Desde ${formatPriceMinor(50_000, "PYG", "es")}`,
    );
  });

  it("says only the free word for a free cheapest type: never 'Desde Gratis'", () => {
    expect(publicPriceFromText(0, "PYG", "Gratis", "es", desde)).toBe("Gratis");
  });

  it("is null with no price, or with one that cannot be formatted", () => {
    expect(publicPriceFromText(null, "PYG", "Gratis", "es", desde)).toBeNull();
    expect(publicPriceFromText(50_000, "pyg", "Gratis", "es", desde)).toBeNull();
  });
});

describe("publicEventPage", () => {
  const payload = { event: EVENT_ROW, ticket_types: [TYPE_ROW] };

  // Captured from the local API (`POST /rest/v1/rpc/get_public_event` with the anon key), not written by
  // hand: it pins what PostgREST really sends, which is what the page receives in production. Note the
  // microseconds and the "+00:00" instead of "Z" in the instants, the bigint as a JSON number, and the
  // enum as plain text.
  const REAL_PAYLOAD = {
    event: {
      id: "22222222-2222-2222-2222-222222222222",
      city: "Asunción",
      slug: "demo-noche",
      title: "Noche Neón",
      status: "published",
      address: "Av. Mcal. López 1234",
      ends_at: "2026-11-20T00:46:08.457441+00:00",
      map_url: null,
      category: null,
      currency: "PYG",
      timezone: "America/Asuncion",
      starts_at: "2026-11-19T18:46:08.457441+00:00",
      venue_name: "Casa de la Música",
      description: "Una noche de música.\nSegunda línea.",
      organization: { name: "Ñandú Producciones", slug: "demo-org" },
      cover_image_path: "cover-1.jpg",
      max_entries_per_order: 6,
      allow_separate: true,
      allow_group: true,
      recipient_names: "optional",
    },
    ticket_types: [
      {
        id: "33333333-3333-3333-3333-333333333331",
        name: "General",
        quantity: 100,
        committed: 0,
        perk_label: null,
        description: null,
        price_minor: 50_000,
        sale_ends_at: null,
        max_per_order: null,
        min_per_order: 1,
        sale_starts_at: null,
      },
      {
        id: "33333333-3333-3333-3333-333333333332",
        name: "VIP",
        quantity: 10,
        committed: 0,
        perk_label: "Open bar",
        description: null,
        price_minor: 150_000,
        sale_ends_at: null,
        max_per_order: 4,
        min_per_order: 2,
        sale_starts_at: null,
      },
    ],
  };

  it("reads the payload the database really sends", () => {
    const page = publicEventPage(REAL_PAYLOAD, "2026-11-19T12:00:00.000Z");
    expect(page?.event.startsAt).toBe("2026-11-19T18:46:08.457Z"); // microseconds cut, "+00:00" read
    expect(page?.event.currency).toBe("PYG");
    expect(page?.event.organization).toEqual({ name: "Ñandú Producciones", slug: "demo-org" });
    expect(page?.ticketTypes.unreadable).toBe(0);
    expect(page?.ticketTypes.types.map((t) => [t.name, t.state, t.maxSelectable])).toEqual([
      ["General", "on_sale", 6], // the event's cap of 6 is below the 100 in stock
      ["VIP", "on_sale", 4], // the type's own maximum of 4
    ]);
  });

  it("reads the event and its types", () => {
    const page = publicEventPage(payload, NOW);
    expect(page?.event.title).toBe("Noche Neón");
    expect(page?.ticketTypes.types.map((t) => t.name)).toEqual(["General"]);
  });

  it("answers null for a draft, a second lock behind the database function", () => {
    expect(publicEventPage({ ...payload, event: { ...EVENT_ROW, status: "draft" } }, NOW)).toBeNull();
  });

  it("answers null when there is no event, and for a payload of the wrong shape", () => {
    expect(publicEventPage(null, NOW)).toBeNull();
    expect(publicEventPage(undefined, NOW)).toBeNull();
    expect(publicEventPage("noche-neon", NOW)).toBeNull();
    expect(publicEventPage({}, NOW)).toBeNull();
    expect(publicEventPage({ event: null, ticket_types: [] }, NOW)).toBeNull();
  });

  it("keeps an event that is over or cancelled, with no types to buy", () => {
    const over = publicEventPage(
      {
        ...payload,
        event: { ...EVENT_ROW, starts_at: "2027-07-08T00:00:00.000Z", ends_at: "2027-07-09T00:00:00.000Z" },
      },
      NOW,
    );
    expect(over?.event.status).toBe("published");
    expect(eventSaleState(over?.event.status, over?.event.endsAt, NOW)).toBe("ended");
    expect(over?.ticketTypes.types[0]?.state).toBe("on_sale"); // the type's own window says nothing about the event

    const cancelled = publicEventPage({ ...payload, event: { ...EVENT_ROW, status: "cancelled" } }, NOW);
    expect(cancelled).not.toBeNull();
    expect(eventSaleState(cancelled?.event.status, cancelled?.event.endsAt, NOW)).toBe("cancelled");
  });

  it("reads an event with no types at all", () => {
    const page = publicEventPage({ event: EVENT_ROW, ticket_types: [] }, NOW);
    expect(page?.ticketTypes).toEqual({ types: [], unreadable: 0 });
  });
});

describe("formatEventWhen", () => {
  it("gives the parts of a same-day event in New York", () => {
    const when = formatEventWhen("2027-07-16T00:00:00.000Z", "2027-07-16T03:00:00.000Z", NY, "en");
    expect(when).toEqual({
      startDay: "Thu, Jul 15, 2027",
      startTime: "8:00 PM",
      endDay: "Thu, Jul 15, 2027",
      endTime: "11:00 PM",
      sameDay: true,
    });
  });

  it("says so when the event runs past midnight there", () => {
    const when = formatEventWhen("2027-07-16T03:00:00.000Z", "2027-07-16T05:00:00.000Z", NY, "en");
    expect(when?.sameDay).toBe(false);
    expect(when?.startDay).toBe("Thu, Jul 15, 2027");
    expect(when?.endDay).toBe("Fri, Jul 16, 2027");
    expect(when?.endTime).toBe("1:00 AM");
  });

  it("works in the event's own zone too, whichever side of midnight it is", () => {
    const sameDay = formatEventWhen("2027-07-16T15:00:00.000Z", "2027-07-16T17:00:00.000Z", ASU, "es");
    expect(sameDay?.sameDay).toBe(true);

    const pastMidnight = formatEventWhen("2027-07-16T02:30:00.000Z", "2027-07-16T04:30:00.000Z", ASU, "es");
    expect(pastMidnight?.sameDay).toBe(false);
  });

  it("speaks the page's language", () => {
    const es = formatEventWhen("2027-07-16T00:00:00.000Z", "2027-07-16T03:00:00.000Z", NY, "es");
    const en = formatEventWhen("2027-07-16T00:00:00.000Z", "2027-07-16T03:00:00.000Z", NY, "en");
    expect(es?.startDay).toBe("jue, 15 jul 2027");
    expect(es?.startTime).toBe("20:00");
    expect(es?.startDay).not.toBe(en?.startDay);
  });

  it("answers null when it cannot read an instant, the zone or the language", () => {
    expect(formatEventWhen("nope", "2027-07-16T03:00:00.000Z", NY, "en")).toBeNull();
    expect(formatEventWhen("2027-07-16T00:00:00.000Z", null, NY, "en")).toBeNull();
    expect(formatEventWhen("2027-07-16T00:00:00.000Z", "2027-07-16T03:00:00.000Z", "Mars/Olympus", "en")).toBeNull();
    expect(formatEventWhen("2027-07-16T00:00:00.000Z", "2027-07-16T03:00:00.000Z", NY, "not a language")).toBeNull();
  });
});
