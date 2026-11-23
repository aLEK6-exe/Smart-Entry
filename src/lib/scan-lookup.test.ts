// 3.5 Part 2: tests of the manual lookup's pure halves (src/lib/scan-lookup.ts) — the pack
// search (the name substring and the order reference handle), the typed-code text (a raw
// token, or the buyer's link whose last path segment is one), and the token-shape predicate
// that decides which handle the typed text walks.

import { describe, expect, it } from "vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { base64urlEncode } from "@/lib/encoding";
import type { EventPack, EventPackTicket } from "@/lib/event-pack";
import { isTokenShaped, lookupMatches, MAX_LOOKUP_MATCHES, ticketCodeOf } from "@/lib/scan-lookup";
import { signTicketToken, verifyTicketToken } from "@/lib/ticket-token";

const EVENT = "11111111-1111-4111-8111-111111111111";
const ORDER = "33333333-3333-4333-8333-333333333333";
const TYPE = "22222222-2222-4222-8222-222222222222";

const { secretKey, publicKey } = ed25519.keygen();

function ticket(id: string, partial: Partial<EventPackTicket> = {}): EventPackTicket {
  return {
    id,
    order: ORDER,
    orderRef: null,
    type: TYPE,
    holder: "Ana",
    entries: 1,
    used: 0,
    voided: false,
    ...partial,
  };
}

function packOf(tickets: EventPackTicket[]): EventPack {
  return {
    version: 1,
    createdAt: "2026-11-23T12:00:00Z",
    event: { id: EVENT, org: "55555555-5555-4555-8555-555555555555", orgName: "Org", title: "Fiesta", startsAt: "2026-12-31T21:00:00Z", endsAt: "2027-01-01T05:00:00Z", timezone: "America/Asuncion" },
    keys: [{ kid: 1, publicKey: base64urlEncode(publicKey), status: "active" }],
    types: [{ id: TYPE, name: "General", perk: null }],
    tickets,
    scans: [],
  };
}

function signForTest(): string {
  // A validly shaped token for THIS event; only the shape matters to these tests, but
  // signing honestly costs nothing.
  return signTicketToken(
    { eventId: EVENT, ticketId: "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e", entries: 1 },
    { kid: 1, secretKey },
  );
}

describe("lookupMatches (the name and reference handles)", () => {
  const tickets = [
    ticket("t1", { holder: "Ana Maria Lopez" }),
    ticket("t2", { holder: "Familia Gonzalez", orderRef: "5CR46F5G", entries: 4 }),
    ticket("t3", { holder: "ana lucia", orderRef: "8YCW2Q4B" }),
    ticket("t4", { holder: "Bo", voided: true }),
  ];

  it("matches the holder's name as a case-insensitive substring", () => {
    expect(lookupMatches(packOf(tickets), "ana").map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(lookupMatches(packOf(tickets), "  ANA ").map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(lookupMatches(packOf(tickets), "gonzalez").map((t) => t.id)).toEqual(["t2"]);
  });

  it("matches the order reference exactly, case-insensitively — the human word off the e-mail", () => {
    expect(lookupMatches(packOf(tickets), "5CR46F5G").map((t) => t.id)).toEqual(["t2"]);
    expect(lookupMatches(packOf(tickets), "5cr46f5g").map((t) => t.id)).toEqual(["t2"]);
    // A partial reference is not the word: no match, no near-miss.
    expect(lookupMatches(packOf(tickets), "5CR46")).toEqual([]);
  });

  it("never finds a reference where the pack has none — a pre-3.5 pack's honest nothing", () => {
    expect(lookupMatches(packOf(tickets), "some-reference")).toEqual([]);
  });

  it("lists voided tickets too — the revocation list rides the pack, and the row shows its badge", () => {
    expect(lookupMatches(packOf(tickets), "bo").map((t) => t.id)).toEqual(["t4"]);
  });

  it("answers nothing for an empty or blank query", () => {
    expect(lookupMatches(packOf(tickets), "")).toEqual([]);
    expect(lookupMatches(packOf(tickets), "   ")).toEqual([]);
  });

  it("caps the list so one letter cannot paint a whole event", () => {
    const many = Array.from({ length: MAX_LOOKUP_MATCHES + 10 }, (_, index) =>
      ticket(`t${index}`, { holder: `Persona ${index}` }),
    );
    expect(lookupMatches(packOf(many), "persona")).toHaveLength(MAX_LOOKUP_MATCHES);
  });
});

describe("ticketCodeOf (the typed-code handle's text)", () => {
  it("returns a plain query unchanged — a name, a reference, a raw token", () => {
    expect(ticketCodeOf("Ana")).toBe("Ana");
    expect(ticketCodeOf(" 5CR46F5G ")).toBe("5CR46F5G");
    expect(ticketCodeOf("abc.def-ghi")).toBe("abc.def-ghi");
  });

  it("takes the buyer's LINK: the last path segment is the token", () => {
    expect(ticketCodeOf("https://smartentry.example/es/ticket/THE-TOKEN")).toBe("THE-TOKEN");
    expect(ticketCodeOf("http://host:3000/en/ticket/THE-TOKEN")).toBe("THE-TOKEN");
    // A bare path is not a link — it stays itself (the verifier will answer malformed).
    expect(ticketCodeOf("/es/ticket/THE-TOKEN")).toBe("/es/ticket/THE-TOKEN");
  });
});

describe("isTokenShaped (which handle the text walks)", () => {
  const keys = new Map([[1, publicKey]]);

  it("a name and a reference are never token-shaped — they are malformed at the structure step", () => {
    expect(isTokenShaped(verifyTicketToken("Ana Maria Lopez", { keys }))).toBe(false);
    expect(isTokenShaped(verifyTicketToken("5CR46F5G", { keys }))).toBe(false);
    expect(isTokenShaped(verifyTicketToken("", { keys }))).toBe(false);
  });

  it("a real token is token-shaped — verified, and failed at the key or event steps alike", () => {
    const token = signForTest();
    expect(isTokenShaped(verifyTicketToken(token, { keys }))).toBe(true);
    // An unknown kid is still a token-shaped answer (red: forged), and so is a wrong event.
    expect(isTokenShaped(verifyTicketToken(token, { keys: new Map() }))).toBe(true);
    expect(
      isTokenShaped(
        verifyTicketToken(token, { keys, eventId: "44444444-4444-4444-8444-444444444444" }),
      ),
    ).toBe(true);
  });
});
