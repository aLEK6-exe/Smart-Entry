import { describe, expect, it } from "vitest";
import {
  isOrderStatus,
  orderBadgeTone,
  orderHolding,
  orderStepStates,
  readIssuedTickets,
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
  it("reads the tickets of an order: each holder, and how many each admits", () => {
    expect(
      readIssuedTickets([
        { holder_name: "Bo", entries: 1 },
        { holder_name: "Cai", entries: 1 },
        { holder_name: "Familia Paz", entries: 4 },
      ]),
    ).toEqual([
      { holderName: "Bo", entries: 1 },
      { holderName: "Cai", entries: 1 },
      { holderName: "Familia Paz", entries: 4 },
    ]);
  });

  it("keeps the order the query asked for, and an empty list is a readable answer", () => {
    expect(readIssuedTickets([])).toEqual([]);
  });

  it("refuses anything that is not a list of rows, whole", () => {
    expect(readIssuedTickets(null)).toBeNull();
    expect(readIssuedTickets("rows")).toBeNull();
    expect(readIssuedTickets([{ holder_name: "Bo", entries: 1 }, "not a row"])).toBeNull();
  });

  it("refuses a holder name that is not a stored name: blank, two lines, too long, not text", () => {
    expect(readIssuedTickets([{ holder_name: "", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ holder_name: "Bo\nPaz", entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ holder_name: "a".repeat(201), entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ holder_name: 7, entries: 1 }])).toBeNull();
    expect(readIssuedTickets([{ entries: 1 }])).toBeNull();
    // Exactly 200 characters is a stored name (the buyer name's own limit).
    expect(readIssuedTickets([{ holder_name: "a".repeat(200), entries: 1 }])).not.toBeNull();
  });

  it("refuses an entries that is not a whole number of people", () => {
    for (const entries of [0, -1, 1.5, "2", null, undefined]) {
      expect(readIssuedTickets([{ holder_name: "Bo", entries }])).toBeNull();
    }
  });
});
