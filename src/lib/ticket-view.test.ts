import { describe, expect, it } from "vitest";
import {
  readOrderEmailFacts,
  readSiblingTickets,
  readTicketEmailFacts,
  readTicketPage,
} from "@/lib/ticket-view";

const ORDER = "123e4567-e89b-42d3-a456-426614174000";
const EVENT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TYPE_A = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";
const TYPE_B = "4a3c9d2e-8b1f-4c6a-9e5d-7f2b1a0c3e9f";
const TICKET_1 = "0f8fad5b-d9cb-469f-a165-70867728950a";
const TICKET_2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TICKET_3 = "9f1c2b34-5678-4a9b-8cde-f01234567890";

function ticketRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: TICKET_1,
    order_id: ORDER,
    ticket_type_id: TYPE_A,
    holder_name: "Ana R.",
    entries: 1,
    entries_used: 0,
    status: "issued",
    ...overrides,
  };
}

function pageRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...ticketRow(),
    ticket_types: { id: TYPE_A, name: "General", perk_label: null },
    events: {
      id: EVENT,
      title: "Noche Neón",
      starts_at: "2026-12-31T22:00:00+00:00",
      ends_at: "2027-01-01T06:00:00+00:00",
      timezone: "America/Asuncion",
      venue_name: "Club Paraguay",
      address: null,
    },
    orders: { reference: "ABCD1234" },
    ...overrides,
  };
}

describe("readTicketPage", () => {
  it("reads the whole view: type, event, order reference, allowance, status", () => {
    const view = readTicketPage(pageRow());
    expect(view).not.toBeNull();
    expect(view?.ticketId).toBe(TICKET_1);
    expect(view?.orderReference).toBe("ABCD1234");
    expect(view?.typeName).toBe("General");
    expect(view?.eventTitle).toBe("Noche Neón");
    expect(view?.eventTimezone).toBe("America/Asuncion");
    expect(view?.eventVenue).toBe("Club Paraguay");
    expect(view?.holderName).toBe("Ana R.");
    expect(view?.entries).toBe(1);
    expect(view?.entriesUsed).toBe(0);
    expect(view?.status).toBe("issued");
    expect(view?.eventId).toBe(EVENT);
  });

  it("a group pass carries its allowance, and entries used above it is NOT a refusal (over-admission is a fact)", () => {
    const view = readTicketPage(pageRow({ entries: 4, entries_used: 5 }));
    expect(view?.entries).toBe(4);
    expect(view?.entriesUsed).toBe(5);
  });

  it("a voided ticket reads (the page says so; the scanner's revocation list is 3.2's referee)", () => {
    expect(readTicketPage(pageRow({ status: "voided" }))?.status).toBe("voided");
  });

  it("the venue falls back to the address, and a perk label reads when there is one", () => {
    const row = pageRow();
    (row.events as Record<string, unknown>).venue_name = null;
    (row.events as Record<string, unknown>).address = "Av. Mcal. López 1234";
    (row.ticket_types as Record<string, unknown>).perk_label = "incluye bebida";
    const view = readTicketPage(row);
    expect(view?.eventVenue).toBe("Av. Mcal. López 1234");
    expect(view?.typePerk).toBe("incluye bebida");
  });

  it("refuses the rows it cannot vouch for, whole", () => {
    expect(readTicketPage(null)).toBeNull();
    expect(readTicketPage({ ...pageRow(), id: "not-a-uuid" })).toBeNull();
    expect(readTicketPage(pageRow({ holder_name: "  " }))).toBeNull();
    expect(readTicketPage(pageRow({ entries: 0 }))).toBeNull();
    expect(readTicketPage(pageRow({ entries_used: -1 }))).toBeNull();
    expect(readTicketPage(pageRow({ status: "refunded" }))).toBeNull();
    expect(readTicketPage({ ...pageRow(), ticket_types: null })).toBeNull();
    expect(readTicketPage({ ...pageRow(), events: { title: "" } })).toBeNull();
    expect(readTicketPage({ ...pageRow(), orders: { reference: "TOO-LONG-REF" } })).toBeNull();
  });
});

describe("readSiblingTickets", () => {
  function siblingRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      ...ticketRow(),
      ticket_types: { id: TYPE_A, name: "General", sort_order: 1, created_at: "2026-11-02" },
      ...overrides,
    };
  }

  it("reads the order's tickets, voided included, with the type's own name", () => {
    const rows = readSiblingTickets([
      siblingRow(),
      siblingRow({ id: TICKET_2, holder_name: "Beto", status: "voided" }),
    ]);
    expect(rows).not.toBeNull();
    expect(rows?.map((row) => row.holderName)).toEqual(["Ana R.", "Beto"]);
    expect(rows?.[0]?.typeName).toBe("General");
    expect(rows?.[1]?.status).toBe("voided");
  });

  it("sorts the way the QR e-mail lists them: line order first, then holder name", () => {
    const rows = readSiblingTickets([
      siblingRow({ holder_name: "Zoe" }),
      siblingRow({
        id: TICKET_2,
        ticket_type_id: TYPE_B,
        holder_name: "Ana",
        ticket_types: { id: TYPE_B, name: "VIP", sort_order: 0, created_at: "2026-11-01" },
      }),
      siblingRow({ id: TICKET_3, holder_name: "Beto" }),
    ]);
    expect(rows?.map((row) => row.holderName)).toEqual(["Ana", "Beto", "Zoe"]);
    expect(rows?.map((row) => row.typeName)).toEqual(["VIP", "General", "General"]);
  });

  it("refuses one bad row whole", () => {
    expect(readSiblingTickets([siblingRow(), siblingRow({ id: "nope" })])).toBeNull();
    expect(readSiblingTickets([siblingRow(), siblingRow({ ticket_types: { name: "  " } })])).toBeNull();
    expect(readSiblingTickets([siblingRow(), siblingRow({ ticket_types: null })])).toBeNull();
    expect(readSiblingTickets("nope")).toBeNull();
  });
});

function emailOrderRow(): Record<string, unknown> {
  return {
    id: ORDER,
    event_id: EVENT,
    reference: "ABCD1234",
    status: "approved",
    buyer_name: "Ana R.",
    buyer_email: "ana@example.com",
    events: {
      title: "Noche Neón",
      starts_at: "2026-12-31T22:00:00+00:00",
      timezone: "America/Asuncion",
      venue_name: "Club Paraguay",
      address: null,
    },
    order_items: [
      { ticket_types: { id: TYPE_B, name: "VIP", sort_order: 0, created_at: "2026-11-01" } },
      { ticket_types: { id: TYPE_A, name: "General", sort_order: 1, created_at: "2026-11-02" } },
    ],
  };
}

describe("readTicketEmailFacts", () => {
  it("reads the buyer, the event and the tickets grouped and sorted by their line", () => {
    const facts = readTicketEmailFacts(
      emailOrderRow(),
      [
        ticketRow({ id: TICKET_1, ticket_type_id: TYPE_A, holder_name: "Zoe" }),
        ticketRow({ id: TICKET_2, ticket_type_id: TYPE_B, holder_name: "Beto" }),
        ticketRow({ id: TICKET_3, ticket_type_id: TYPE_A, holder_name: "Ana" }),
      ],
    );
    expect(facts).not.toBeNull();
    expect(facts?.buyerEmail).toBe("ana@example.com");
    expect(facts?.typeNames.get(TYPE_B)).toBe("VIP");
    // VIP sorts first (sort_order 0), then General's holders alphabetically.
    expect(facts?.tickets.map((t) => `${t.ticketTypeId}:${t.holderName}`)).toEqual([
      `${TYPE_B}:Beto`,
      `${TYPE_A}:Ana`,
      `${TYPE_A}:Zoe`,
    ]);
  });

  it("a ticket whose line is gone sorts last, honestly (the order's history is real)", () => {
    const facts = readTicketEmailFacts(
      { ...emailOrderRow(), order_items: [{ ticket_types: { id: TYPE_A, name: "General", sort_order: 0, created_at: "2026-11-01" } }] },
      [
        ticketRow({ id: TICKET_1, ticket_type_id: TYPE_A, holder_name: "Ana" }),
        ticketRow({ id: TICKET_2, ticket_type_id: TYPE_B, holder_name: "Beto" }),
      ],
    );
    expect(facts?.tickets.map((t) => t.holderName)).toEqual(["Ana", "Beto"]);
  });

  it("refuses what it cannot vouch for, whole (some QRs attached is worse than none)", () => {
    expect(readTicketEmailFacts(null, [])).toBeNull();
    expect(readTicketEmailFacts({ ...emailOrderRow(), buyer_email: "" }, [])).toBeNull();
    expect(readTicketEmailFacts(emailOrderRow(), [ticketRow(), ticketRow({ entries: 0 })])).toBeNull();
    expect(
      readTicketEmailFacts({ ...emailOrderRow(), order_items: [{ ticket_types: null }] }, []),
    ).toBeNull();
  });
});

describe("readOrderEmailFacts", () => {
  it("reads the reference, the buyer, the title and the org slug (the queue's link)", () => {
    const row = emailOrderRow();
    (row.events as Record<string, unknown>).organizations = { slug: "demo-noche" };
    const facts = readOrderEmailFacts(row);
    expect(facts).toEqual({
      orderId: ORDER,
      eventId: EVENT,
      orgSlug: "demo-noche",
      reference: "ABCD1234",
      buyerName: "Ana R.",
      buyerEmail: "ana@example.com",
      eventTitle: "Noche Neón",
    });
  });

  it("refuses a row without the organization (the queue link would be a guess)", () => {
    expect(readOrderEmailFacts({ ...emailOrderRow(), events: { title: "X" } })).toBeNull();
    expect(readOrderEmailFacts(null)).toBeNull();
  });
});
