import { describe, expect, it } from "vitest";
import { EVENT_PACK_VERSION, readEventPack, writeEventPack, type EventPack, type EventPackScan } from "@/lib/event-pack";

// The wire shape, exactly as get_event_pack emits it (snake keys, jsonb). goodPack() returns a
// fresh deep copy so each test can wound one field and expect the whole read to fail.

const ID = {
  event: "00000000-0000-0000-0000-00000000e201",
  org: "00000000-0000-0000-0000-00000000e000",
  typeA: "00000000-0000-0000-0000-00000000e301",
  typeB: "00000000-0000-0000-0000-00000000e302",
  orderA: "00000000-0000-0000-0000-00000000e401",
  orderB: "00000000-0000-0000-0000-00000000e402",
  ticketA: "00000000-0000-0000-0000-00000000e601",
  ticketB: "00000000-0000-0000-0000-00000000e602",
};

function goodPack(): Record<string, unknown> {
  return {
    version: 1,
    created_at: "2026-12-01T12:00:00.000Z",
    event: {
      id: ID.event,
      org: ID.org,
      org_name: "Hand Org",
      title: "Hand Both",
      starts_at: "2026-12-05T23:00:00.000Z",
      ends_at: "2026-12-06T06:00:00.000Z",
      timezone: "America/Asuncion",
    },
    keys: [
      { kid: 1, public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", status: "active" },
      { kid: 2, public_key: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", status: "retired" },
    ],
    types: [
      { id: ID.typeA, name: "General", perk: null },
      { id: ID.typeB, name: "VIP", perk: "bebida incluida" },
    ],
    tickets: [
      { id: ID.ticketA, order: ID.orderA, order_ref: "5CR46F5G", type: ID.typeA, holder: "Ana EP", entries: 1, used: 0, voided: false },
      { id: ID.ticketB, order: ID.orderB, order_ref: "8YCW2Q4B", type: ID.typeA, holder: "Familia EP", entries: 3, used: 2, voided: true },
    ],
    scans: [
      { ticket: ID.ticketA, entries: 1, at: "2026-12-06T01:00:00.000Z", gate: "Puerta A", staff: "owner@hand.test" },
      { ticket: null, entries: 2, at: "2026-12-06T01:05:00.000Z", gate: null, staff: null },
    ],
  };
}

function textOf(body: unknown): string {
  return JSON.stringify(body);
}

/** Wounds one top-level field of a good pack. */
function withTop(field: string, value: unknown): string {
  return textOf({ ...goodPack(), [field]: value });
}

/** Wounds one field of the first row of a list. */
function withRow(list: string, field: string, value: unknown): string {
  const body = goodPack();
  const rows = body[list] as Record<string, unknown>[];
  rows[0] = { ...rows[0], [field]: value };
  return textOf(body);
}

describe("readEventPack", () => {
  it("reads a full pack into the client shape", () => {
    const pack = readEventPack(textOf(goodPack()));
    expect(pack).not.toBeNull();
    const p = pack as EventPack;
    expect(p.version).toBe(EVENT_PACK_VERSION);
    expect(p.createdAt).toBe("2026-12-01T12:00:00.000Z");
    expect(p.event).toEqual({
      id: ID.event,
      org: ID.org,
      orgName: "Hand Org",
      title: "Hand Both",
      startsAt: "2026-12-05T23:00:00.000Z",
      endsAt: "2026-12-06T06:00:00.000Z",
      timezone: "America/Asuncion",
    });
    expect(p.keys).toEqual([
      { kid: 1, publicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", status: "active" },
      { kid: 2, publicKey: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB", status: "retired" },
    ]);
    expect(p.types[1]?.perk).toBe("bebida incluida");
    expect(p.tickets[1]).toEqual({
      id: ID.ticketB,
      order: ID.orderB,
      orderRef: "8YCW2Q4B",
      type: ID.typeA,
      holder: "Familia EP",
      entries: 3,
      used: 2,
      voided: true,
    });
    expect(p.scans[1]).toEqual({
      ticket: null,
      entries: 2,
      at: "2026-12-06T01:05:00.000Z",
      gate: null,
      staff: null,
    });
  });

  it("accepts empty lists (an event with no tickets yet still prepares)", () => {
    const body = { ...goodPack(), keys: [], types: [], tickets: [], scans: [] };
    const pack = readEventPack(textOf(body));
    expect(pack?.tickets).toEqual([]);
  });

  it("rejects text that is not JSON, and JSON that is not an object", () => {
    expect(readEventPack("not json at all")).toBeNull();
    expect(readEventPack('"just a string"')).toBeNull();
    expect(readEventPack("[1,2,3]")).toBeNull();
    expect(readEventPack("null")).toBeNull();
    expect(readEventPack("")).toBeNull();
  });

  it("rejects any version but this build's, so a new format reads as no pack", () => {
    expect(readEventPack(withTop("version", 2))).toBeNull();
    expect(readEventPack(withTop("version", 0))).toBeNull();
    expect(readEventPack(withTop("version", "1"))).toBeNull();
    const noVersion = goodPack();
    delete noVersion.version;
    expect(readEventPack(textOf(noVersion))).toBeNull();
  });

  it("rejects a created_at that is not a clock reading", () => {
    expect(readEventPack(withTop("created_at", "next Friday"))).toBeNull();
    expect(readEventPack(withTop("created_at", ""))).toBeNull();
    expect(readEventPack(withTop("created_at", 123))).toBeNull();
  });

  it("rejects a wounded event block", () => {
    const goodEvent = goodPack().event as Record<string, unknown>;
    expect(readEventPack(withTop("event", null))).toBeNull();
    expect(readEventPack(withTop("event", { ...goodEvent, id: "not-a-uuid" }))).toBeNull();
    expect(readEventPack(withTop("event", { ...goodEvent, title: "two\nlines" }))).toBeNull();
    expect(readEventPack(withTop("event", { ...goodEvent, starts_at: "soon" }))).toBeNull();
  });

  it("rejects lists that are not lists", () => {
    for (const list of ["keys", "types", "tickets", "scans"]) {
      expect(readEventPack(withTop(list, null))).toBeNull();
      expect(readEventPack(withTop(list, {}))).toBeNull();
    }
  });

  it("rejects a wounded key row (kid range, status vocabulary)", () => {
    expect(readEventPack(withRow("keys", "kid", 0))).toBeNull();
    expect(readEventPack(withRow("keys", "kid", 256))).toBeNull();
    expect(readEventPack(withRow("keys", "kid", 1.5))).toBeNull();
    expect(readEventPack(withRow("keys", "status", "weird"))).toBeNull();
    expect(readEventPack(withRow("keys", "public_key", ""))).toBeNull();
  });

  it("rejects a wounded type row but accepts a null perk", () => {
    expect(readEventPack(withRow("types", "id", "x"))).toBeNull();
    expect(readEventPack(withRow("types", "name", ""))).toBeNull();
    expect(readEventPack(withRow("types", "perk", 42))).toBeNull();
    const pack = readEventPack(withRow("types", "perk", null));
    expect(pack?.types[0]?.perk).toBeNull();
  });

  it("rejects a wounded ticket row (the table's own checks, mirrored)", () => {
    expect(readEventPack(withRow("tickets", "entries", 0))).toBeNull();
    expect(readEventPack(withRow("tickets", "entries", 10001))).toBeNull();
    expect(readEventPack(withRow("tickets", "used", -1))).toBeNull();
    expect(readEventPack(withRow("tickets", "voided", "yes"))).toBeNull();
    expect(readEventPack(withRow("tickets", "holder", ""))).toBeNull();
    expect(readEventPack(withRow("tickets", "holder", null))).toBeNull();
    expect(readEventPack(withRow("tickets", "order", "EP0001"))).toBeNull();
  });

  it("rejects a scan with entries 0 (the door ships only admissions) or a bad clock", () => {
    expect(readEventPack(withRow("scans", "entries", 0))).toBeNull();
    expect(readEventPack(withRow("scans", "entries", 2.5))).toBeNull();
    expect(readEventPack(withRow("scans", "at", "a while ago"))).toBeNull();
    expect(readEventPack(withRow("scans", "staff", 7))).toBeNull();
    expect(readEventPack(withRow("scans", "ticket", "t1"))).toBeNull();
  });

  it("keeps a scan's id when one rides (a merged delta row) and rejects an id that is not a uuid", () => {
    const SCAN_ID = "00000000-0000-0000-0000-00000000e701";
    const withId = readEventPack(withRow("scans", "id", SCAN_ID));
    expect(withId?.scans[0]).toMatchObject({ id: SCAN_ID, ticket: ID.ticketA });
    expect(readEventPack(withRow("scans", "id", "scan-1"))).toBeNull();
    expect(readEventPack(withRow("scans", "id", 7))).toBeNull();
  });

  it("one bad row anywhere fails the whole pack, never half a pack", () => {
    const body = goodPack();
    const tickets = body.tickets as Record<string, unknown>[];
    // The SECOND row is the bad one: the reader must not return the first and drop the rest.
    tickets[1] = { ...tickets[1], entries: -3 };
    expect(readEventPack(textOf(body))).toBeNull();
  });
});

describe("order_ref (3.5's optional handle: the manual lookup's second grip)", () => {
  it("rides the ticket as the human reference, one word, no version bump", () => {
    const pack = readEventPack(textOf(goodPack())) as EventPack;
    expect(pack.tickets[0]?.orderRef).toBe("5CR46F5G");
  });

  it("reads a pack downloaded BEFORE 3.5 (no order_ref anywhere) with null refs — the honest nothing, never a failed read", () => {
    const body = goodPack();
    for (const ticket of body.tickets as Record<string, unknown>[]) {
      delete ticket.order_ref;
    }
    const pack = readEventPack(textOf(body)) as EventPack;
    expect(pack.tickets.map((ticket) => ticket.orderRef)).toEqual([null, null]);
  });

  it("accepts an explicit null and refuses a wounded ref (a number, an empty string) — present, it must be a word", () => {
    expect(readEventPack(withRow("tickets", "order_ref", null))?.tickets[0]?.orderRef).toBeNull();
    expect(readEventPack(withRow("tickets", "order_ref", 7))).toBeNull();
    expect(readEventPack(withRow("tickets", "order_ref", ""))).toBeNull();
    expect(readEventPack(withRow("tickets", "order_ref", "two\nlines"))).toBeNull();
  });

  it("survives the merge's write/read round trip with its value and its honest null alike", () => {
    const pack = readEventPack(textOf(goodPack())) as EventPack;
    const again = readEventPack(writeEventPack(pack)) as EventPack;
    expect(again.tickets.map((ticket) => ticket.orderRef)).toEqual(["5CR46F5G", "8YCW2Q4B"]);
    // A pre-3.5 ticket merged forward keeps null — never invented, never dropped.
    const before = goodPack();
    const firstTicket = (before.tickets as Record<string, unknown>[])[0];
    if (firstTicket === undefined) throw new Error("fixture: the good pack ships tickets");
    delete firstTicket.order_ref;
    const old = readEventPack(textOf(before)) as EventPack;
    expect(readEventPack(writeEventPack(old))?.tickets[0]?.orderRef).toBeNull();
    expect(writeEventPack(old)).toContain('"order_ref":null');
  });
});

describe("writeEventPack (3.4's merge path: the stored pack stays the door's wire format)", () => {
  it("round-trips the reader: a pack written back reads byte-equal in shape, ids included", () => {
    const pack = readEventPack(textOf(goodPack())) as EventPack;
    // A merged pack carries scan ids (the delta's dedupe keys) — the writer must keep them.
    const first = pack.scans[0];
    if (first === undefined) throw new Error("fixture: the good pack ships a scan");
    const scans: EventPackScan[] = [...pack.scans, { ...first, id: "00000000-0000-0000-0000-00000000e702" }];
    const merged: EventPack = { ...pack, createdAt: "2026-12-02T12:02:00.000Z", scans };
    const again = readEventPack(writeEventPack(merged));
    expect(again).toEqual(merged);
    // The wire text itself keeps the door's key names — snake_case where the door wrote them.
    const text = writeEventPack(merged);
    expect(text).toContain('"created_at"');
    expect(text).toContain('"org_name"');
    expect(text).toContain('"public_key"');
  });

  it("accepts empty lists and writes them back", () => {
    const empty = { ...goodPack(), keys: [], types: [], tickets: [], scans: [] };
    const pack = readEventPack(textOf(empty)) as EventPack;
    expect(readEventPack(writeEventPack(pack))).toEqual(pack);
  });
});
