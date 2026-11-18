import { describe, expect, it } from "vitest";
import {
  isOrderStatus,
  orderBadgeTone,
  orderHolding,
  orderStepStates,
  readIssuedTickets,
  readOrderLines,
  type OrderStatus,
} from "./order-status";

const byStatus = (read: (status: OrderStatus) => unknown): Record<OrderStatus, unknown> =>
  ({
    pending_payment: read("pending_payment"),
    proof_submitted: read("proof_submitted"),
    approved: read("approved"),
    rejected: read("rejected"),
    expired: read("expired"),
    voided: read("voided"),
  }) as Record<OrderStatus, unknown>;

describe("orderStepStates", () => {
  it("walks the timeline: placed, proof, approved", () => {
    expect(byStatus(orderStepStates)).toEqual({
      pending_payment: { placed: "current", proof: "todo", approved: "todo" },
      proof_submitted: { placed: "done", proof: "current", approved: "todo" },
      approved: { placed: "done", proof: "done", approved: "done" },
      rejected: { placed: "done", proof: "danger", approved: "todo" },
      expired: { placed: "danger", proof: "todo", approved: "todo" },
      voided: { placed: "todo", proof: "todo", approved: "todo" },
    });
  });

  it("gives every living status exactly one step to stand on, with every earlier step done", () => {
    const walk: OrderStatus[] = ["pending_payment", "proof_submitted", "rejected", "expired"];
    for (const status of walk) {
      const steps = orderStepStates(status);
      const states = Object.values(steps) as ("done" | "current" | "danger" | "todo")[];
      const standing = states.filter((state) => state === "current" || state === "danger");
      expect(standing).toHaveLength(1);
      // The steps before the one it stands on are done, the ones after are not yet.
      const at = states.findIndex((state) => state === "current" || state === "danger");
      expect(states.slice(0, at)).toEqual(states.slice(0, at).map(() => "done"));
      expect(states.slice(at + 1).every((state) => state === "todo")).toBe(true);
    }
    // And the two exceptions say so themselves.
    expect(Object.values(orderStepStates("approved"))).toEqual(["done", "done", "done"]);
    expect(Object.values(orderStepStates("voided"))).toEqual(["todo", "todo", "todo"]);
  });
});

describe("orderBadgeTone", () => {
  it("uses the tones the design system has (the 1.13 finding, decided)", () => {
    expect(byStatus(orderBadgeTone)).toEqual({
      pending_payment: "cyan",
      proof_submitted: "cyan",
      approved: "accent",
      rejected: "danger",
      expired: "neutral",
      voided: "neutral",
    });
  });
});

describe("orderHolding", () => {
  it("holds exactly the statuses the proof RPC accepts", () => {
    expect(byStatus(orderHolding)).toEqual({
      pending_payment: true,
      proof_submitted: true,
      rejected: true,
      approved: false,
      expired: false,
      voided: false,
    });
  });
});

describe("isOrderStatus", () => {
  it("accepts the six words and refuses everything else", () => {
    for (const status of ["pending_payment", "proof_submitted", "approved", "rejected", "expired", "voided"]) {
      expect(isOrderStatus(status)).toBe(true);
    }
    expect(isOrderStatus("PENDING_PAYMENT")).toBe(false);
    expect(isOrderStatus("")).toBe(false);
    expect(isOrderStatus(null)).toBe(false);
    expect(isOrderStatus(42)).toBe(false);
  });
});

describe("readIssuedTickets", () => {
  const TYPE_A = "11111111-1111-1111-1111-111111111111";
  const TYPE_B = "22222222-2222-2222-2222-222222222222";
  const T1 = "33333333-3333-3333-3333-333333333333";
  const T2 = "44444444-4444-4444-4444-444444444444";
  const T3 = "55555555-5555-5555-5555-555555555555";

  it("reads the tickets of an order: the id the page link needs, each holder, the line it belongs to, and how many each admits", () => {
    expect(
      readIssuedTickets([
        { id: T1, ticket_type_id: TYPE_A, holder_name: "Bo", entries: 1 },
        { id: T2, ticket_type_id: TYPE_A, holder_name: "Cai", entries: 1 },
        { id: T3, ticket_type_id: TYPE_B, holder_name: "Familia Paz", entries: 4 },
      ]),
    ).toEqual([
      { ticketId: T1, ticketTypeId: TYPE_A, holderName: "Bo", entries: 1 },
      { ticketId: T2, ticketTypeId: TYPE_A, holderName: "Cai", entries: 1 },
      { ticketId: T3, ticketTypeId: TYPE_B, holderName: "Familia Paz", entries: 4 },
    ]);
  });

  it("keeps the order the query asked for, and an empty list is a readable answer", () => {
    expect(readIssuedTickets([])).toEqual([]);
  });

  it("refuses anything that is not a list of rows, whole", () => {
    expect(readIssuedTickets(null)).toBeNull();
    expect(readIssuedTickets("rows")).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "Bo", entries: 1 }, "not a row"])).toBeNull();
  });

  it("refuses a row without the ticket's own id (the page link is minted from it)", () => {
    expect(readIssuedTickets([{ ticket_type_id: TYPE_A, holder_name: "Bo", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: "", ticket_type_id: TYPE_A, holder_name: "Bo", entries: 1 }])).toBeNull();
  });

  it("refuses a row without the ticket type it belongs to", () => {
    expect(readIssuedTickets([{ id: T1, holder_name: "Bo", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: "", holder_name: "Bo", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: 7, holder_name: "Bo", entries: 1 }])).toBeNull();
  });

  it("refuses a holder name that is not a stored name: blank, two lines, too long, not text", () => {
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "Bo\nPaz", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "a".repeat(201), entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: 7, entries: 1 }])).toBeNull();
    // Exactly 200 characters is a stored name (the buyer name's own limit).
    expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "a".repeat(200), entries: 1 }])).not.toBeNull();
  });

  it("refuses an entries that is not a whole number of people", () => {
    for (const entries of [0, -1, 1.5, "2", null, undefined]) {
      expect(readIssuedTickets([{ id: T1, ticket_type_id: TYPE_A, holder_name: "Bo", entries }])).toBeNull();
    }
  });
});

describe("readOrderLines", () => {
  const TYPE_A = "11111111-1111-1111-1111-111111111111";
  const TYPE_B = "22222222-2222-2222-2222-222222222222";

  /** A line row the way the page's embed brings it: the members plus the type it belongs to. */
  function lineRow(overrides: {
    typeId: string;
    name: string;
    sortOrder: number;
    createdAt: string;
    quantity: number;
    deliveryMode?: string;
    holderNames?: string[];
  }) {
    return {
      quantity: overrides.quantity,
      delivery_mode: overrides.deliveryMode ?? "separate",
      holder_names: overrides.holderNames ?? [],
      ticket_types: {
        id: overrides.typeId,
        name: overrides.name,
        sort_order: overrides.sortOrder,
        created_at: overrides.createdAt,
      },
    };
  }

  it("reads the lines with their structure, in the public side's own listing order", () => {
    // VIP sorts first (sort_order 0) even though it arrived second; the tie on sort_order 1
    // falls to created_at, exactly the way get_public_event lists types.
    const rows = [
      lineRow({ typeId: TYPE_A, name: "General", sortOrder: 1, createdAt: "2027-01-02T00:00:00Z", quantity: 4, deliveryMode: "group", holderNames: ["Familia Paz"] }),
      lineRow({ typeId: TYPE_B, name: "VIP", sortOrder: 0, createdAt: "2027-01-01T00:00:00Z", quantity: 2, holderNames: ["Bo", "Ana"] }),
    ];
    const lines = readOrderLines(rows);
    expect(lines).not.toBeNull();
    expect(lines?.map((line) => line.typeName)).toEqual(["VIP", "General"]);
    const vip = lines?.[0];
    expect(vip?.quantity).toBe(2);
    expect(vip?.structure?.mode).toBe("separate");
    expect(vip?.structure?.qrCount).toBe(2);
    expect(vip?.structure?.holderNames).toEqual(["Bo", "Ana"]);
    const general = lines?.[1];
    expect(general?.structure?.mode).toBe("group");
    expect(general?.structure?.qrCount).toBe(1);
  });

  it("reads the legacy shape: a line with no mode and no names is a separate line with none", () => {
    const rows = [
      {
        quantity: 1,
        ticket_types: { id: TYPE_A, name: "General", sort_order: 0, created_at: "2027-01-01T00:00:00Z" },
      },
    ];
    const lines = readOrderLines(rows);
    expect(lines).toEqual([
      {
        ticketTypeId: TYPE_A,
        typeName: "General",
        quantity: 1,
        structure: { typeName: "General", quantity: 1, mode: "separate", qrCount: 1, holderNames: [] },
      },
    ]);
  });

  it("shows a line whose structure it cannot read BARE, and refuses the whole read only for a broken basic", () => {
    // A structure the skeptical reader refuses (a mode that is not one of the two words) leaves
    // the line standing, without a made-up structure.
    const odd = [lineRow({ typeId: TYPE_A, name: "General", sortOrder: 0, createdAt: "2027-01-01T00:00:00Z", quantity: 2, deliveryMode: "mystery" })];
    const lines = readOrderLines(odd);
    expect(lines?.[0]?.structure).toBeNull();
    expect(lines?.[0]?.quantity).toBe(2);
    // A quantity that is not a whole number of people is a row nobody can act on: whole refusal.
    expect(
      readOrderLines([
        lineRow({ typeId: TYPE_A, name: "General", sortOrder: 0, createdAt: "2027-01-01T00:00:00Z", quantity: 2.5 }),
      ]),
    ).toBeNull();
  });

  it("refuses anything that is not a list of rows, whole — and an order always has lines", () => {
    expect(readOrderLines(null)).toBeNull();
    expect(readOrderLines("rows")).toBeNull();
    expect(readOrderLines([])).toBeNull();
    expect(readOrderLines([{ quantity: 2 }, "not a row"])).toBeNull();
    // A type the row cannot name or sort is a row the page cannot place in the listing order.
    expect(
      readOrderLines([
        { quantity: 2, ticket_types: { id: TYPE_A, name: "", sort_order: 0, created_at: "2027-01-01T00:00:00Z" } },
      ]),
    ).toBeNull();
    expect(
      readOrderLines([
        { quantity: 2, ticket_types: { id: TYPE_A, name: "General", created_at: "2027-01-01T00:00:00Z" } },
      ]),
    ).toBeNull();
  });
});
