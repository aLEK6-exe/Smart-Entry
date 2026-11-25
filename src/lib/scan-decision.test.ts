import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { base64urlEncode } from "@/lib/encoding";
import type { EventPack, EventPackKey, EventPackScan, EventPackTicket } from "@/lib/event-pack";
import { admitFromSheet, decideLookupTicket, decideOrderAdmissions, decideScan, toScanRecord, usedBelief, verifyWithPack, type ScanRecord } from "@/lib/scan-decision";
import { signTicketToken } from "@/lib/ticket-token";

const EVENT = "11111111-1111-4111-8111-111111111111";
const OTHER_EVENT = "44444444-4444-4444-8444-444444444444";
const TICKET = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";
const ORDER = "33333333-3333-4333-8333-333333333333";
const TYPE = "22222222-2222-4222-8222-222222222222";

const { secretKey, publicKey } = ed25519.keygen();
const { secretKey: retiredSecret, publicKey: retiredPublic } = ed25519.keygen();
const { secretKey: revokedSecret, publicKey: revokedPublic } = ed25519.keygen();

const KEYS: EventPackKey[] = [
  { kid: 1, publicKey: base64urlEncode(publicKey), status: "active" },
  { kid: 2, publicKey: base64urlEncode(retiredPublic), status: "retired" },
  { kid: 3, publicKey: base64urlEncode(revokedPublic), status: "revoked" },
];

function packOf(partial: { tickets?: EventPackTicket[]; scans?: EventPackScan[] } = {}): EventPack {
  return {
    version: 1,
    createdAt: "2026-11-20T12:00:00Z",
    event: { id: EVENT, org: "55555555-5555-4555-8555-555555555555", orgName: "Org", title: "Fiesta", startsAt: "2026-12-31T21:00:00Z", endsAt: "2027-01-01T05:00:00Z", timezone: "America/Asuncion" },
    keys: KEYS,
    types: [{ id: TYPE, name: "General", perk: "Side stage" }],
    tickets: partial.tickets ?? [],
    scans: partial.scans ?? [],
  };
}

function ticketOf(partial: Partial<EventPackTicket> = {}): EventPackTicket {
  return { id: TICKET, order: ORDER, orderRef: null, type: TYPE, holder: "Ana", entries: 1, used: 0, voided: false, ...partial };
}

function ownRow(entries: number, at: number, gate: string | null = "Puerta A", syncedAt?: number | null): ScanRecord {
  return {
    id: `own-${at}`,
    scannedAt: at,
    outcome: entries > 0 ? "admitted" : "all_used",
    ticketId: TICKET,
    eventId: EVENT,
    entries,
    allowance: 4,
    notInPack: false,
    gate,
    staff: "staff@hand.test",
    deviceId: "device-1",
    ...(syncedAt === undefined ? {} : { syncedAt }),
  };
}

function sign(entries: number, partial: { ticketId?: string; eventId?: string; kid?: number; secretKey?: Uint8Array } = {}): string {
  return signTicketToken(
    { eventId: partial.eventId ?? EVENT, ticketId: partial.ticketId ?? TICKET, entries },
    { kid: partial.kid ?? 1, secretKey: partial.secretKey ?? secretKey },
  );
}

function decide(token: string, pack: EventPack, own: readonly ScanRecord[] = []) {
  return decideScan(verifyWithPack(token, pack), pack, own);
}

describe("decideOrderAdmissions (SCN-26)", () => {
  const sibling = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const third = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const source = ownRow(1, 1000);
  const pack = () => packOf({ tickets: [ticketOf(), ticketOf({ id: sibling }), ticketOf({ id: third })] });

  it("offers every unused separate ticket in the same order", () => {
    expect(decideOrderAdmissions(pack(), TICKET, [source]).map((row) => row.ticketId)).toEqual([sibling, third]);
  });

  it("returns individual one-entry admission outcomes", () => {
    expect(decideOrderAdmissions(pack(), TICKET, [source])[0]).toMatchObject({ kind: "admitted", ticketId: sibling, eventId: EVENT, admitted: 1, used: 1, allowance: 1, notInPack: false });
  });

  it("does not offer tickets without an active source admission", () => {
    expect(decideOrderAdmissions(pack(), TICKET, [])).toEqual([]);
  });

  it.each([
    { voided: true },
    { entries: 4 },
    { used: 1 },
    { order: OTHER_EVENT },
  ])("excludes an ineligible sibling: %j", (fields) => {
    const p = packOf({ tickets: [ticketOf(), ticketOf({ id: sibling, ...fields })] });
    expect(decideOrderAdmissions(p, TICKET, [source])).toEqual([]);
  });

  it("excludes a sibling already admitted locally", () => {
    const admitted = { ...ownRow(1, 2000), ticketId: sibling };
    expect(decideOrderAdmissions(pack(), TICKET, [source, admitted]).map((row) => row.ticketId)).toEqual([third]);
  });

  it("excludes a sibling already admitted in the pack", () => {
    const p = pack();
    p.scans.push({ ticket: sibling, entries: 1, at: "2026-11-20T12:00:00Z", gate: null, staff: null });
    expect(decideOrderAdmissions(p, TICKET, [source]).map((row) => row.ticketId)).toEqual([third]);
  });

  it("ignores unrelated event rows", () => {
    const unrelated = { ...ownRow(1, 2000), ticketId: sibling, eventId: OTHER_EVENT };
    expect(decideOrderAdmissions(pack(), TICKET, [source, unrelated])).toHaveLength(2);
    expect(decideOrderAdmissions(pack(), TICKET, [{ ...source, eventId: OTHER_EVENT }])).toEqual([]);
  });

  it("rejects unknown, voided or group-pass source tickets", () => {
    expect(decideOrderAdmissions(pack(), OTHER_EVENT, [source])).toEqual([]);
    for (const fields of [{ voided: true }, { entries: 4 }]) {
      expect(decideOrderAdmissions(packOf({ tickets: [ticketOf(fields), ticketOf({ id: sibling })] }), TICKET, [source])).toEqual([]);
    }
  });

  it("fails closed on duplicate pack ticket identities", () => {
    const p = pack();
    p.tickets.push(ticketOf({ id: sibling }));
    expect(decideOrderAdmissions(p, TICKET, [source])).toEqual([]);
  });

  it("offers a sibling again after its confirmed reversal", () => {
    const p = pack();
    p.version = 2;
    p.scans = [{ id: sibling, ticket: sibling, entries: 1, at: "2026-11-20T12:00:00Z", gate: null, staff: null }];
    p.reversals = [{ id: third, scanId: sibling, at: "2026-11-20T12:00:20Z" }];
    expect(decideOrderAdmissions(p, TICKET, [source, { ...ownRow(1, 2000), id: sibling, ticketId: sibling }])).toHaveLength(2);
  });

  it("removes order admission eligibility when the source is reversed", () => {
    const p = pack();
    p.version = 2;
    p.scans = [{ id: TICKET, ticket: TICKET, entries: 1, at: "2026-11-20T12:00:00Z", gate: null, staff: null }];
    p.reversals = [{ id: third, scanId: TICKET, at: "2026-11-20T12:00:20Z" }];
    expect(decideOrderAdmissions(p, TICKET, [{ ...source, id: TICKET }])).toEqual([]);
  });
});

describe("verifyWithPack (steps 1-3)", () => {
  const pack = packOf({ tickets: [ticketOf()] });

  it("verifies with the pack's ring and checks the pack's own event", () => {
    expect(decide(sign(1), pack)).toMatchObject({ kind: "admitted" });
    expect(decide(sign(1, { eventId: OTHER_EVENT }), pack)).toEqual({ kind: "wrong_event" });
  });

  it("answers forged for a tampered token, an unknown kid and a revoked key alike", () => {
    const token = sign(1);
    const tampered = `${token.slice(0, 60)}${token[60] === "A" ? "B" : "A"}${token.slice(61)}`;
    expect(decide(tampered, pack)).toEqual({ kind: "forged" });
    expect(decide(sign(1, { kid: 9 }), pack)).toEqual({ kind: "forged" });
    expect(decide(sign(1, { kid: 3, secretKey: revokedSecret }), pack)).toEqual({ kind: "forged" });
  });

  it("still verifies with a retired key, and answers invalid for garbage", () => {
    expect(decide(sign(1, { kid: 2, secretKey: retiredSecret }), pack)).toMatchObject({ kind: "admitted" });
    expect(decide("hello", pack)).toEqual({ kind: "invalid" });
  });
});

describe("decideScan, steps 4-7 over the pack", () => {
  it("admits the first scan of a normal ticket with the pack's own words for type and holder", () => {
    expect(decide(sign(1), packOf({ tickets: [ticketOf()] }))).toEqual({
      kind: "admitted",
      ticketId: TICKET,
      eventId: EVENT,
      used: 1,
      allowance: 1,
      admitted: 1,
      info: { typeName: "General", holder: "Ana", perk: "Side stage" },
      notInPack: false,
    });
  });

  it("rejects the second scan: all entries used, with this device's own admission listed", () => {
    const outcome = decide(sign(1), packOf({ tickets: [ticketOf()] }), [ownRow(1, 1000)]);
    expect(outcome).toMatchObject({ kind: "all_used", used: 1, allowance: 1 });
    expect(outcome.kind === "all_used" && outcome.admissions).toEqual([
      { at: 1000, gate: "Puerta A", staff: "staff@hand.test", entries: 1, own: true },
    ]);
  });

  it("answers voided before counting entries — an anulled pass is anulled", () => {
    const outcome = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 2, voided: true })] }));
    expect(outcome).toMatchObject({ kind: "voided", allowance: 4, info: { typeName: "General" } });
  });

  it("voided still shows the earlier admissions — the door's when, where, by whom (DECISION 9)", () => {
    const pack = packOf({
      tickets: [ticketOf({ entries: 4, used: 0, voided: true })],
      scans: [{ ticket: TICKET, at: "2026-12-31T22:30:00Z", gate: "Puerta A", staff: "a@hand.test", entries: 2 }],
    });
    const own = [ownRow(1, Date.parse("2026-12-31T23:00:00Z"))];
    const outcome = decide(sign(4), pack, own);
    if (outcome.kind !== "voided") throw new Error("expected voided");
    // Newest first: this device's own row, then the pack's.
    expect(outcome.admissions).toEqual([
      { at: Date.parse("2026-12-31T23:00:00Z"), gate: "Puerta A", staff: "staff@hand.test", entries: 1, own: true },
      { at: Date.parse("2026-12-31T22:30:00Z"), gate: "Puerta A", staff: "a@hand.test", entries: 2, own: false },
    ]);
  });

  it("counts the pack's maintained used, the pack's scans and this device's own admissions together", () => {
    const scans: EventPackScan[] = [
      { ticket: TICKET, entries: 2, at: "2026-12-31T22:00:00Z", gate: "Puerta B", staff: "other@hand.test" },
    ];
    // used 1 (maintained) + 2 (pack scan) + 1 (own) = 4 of 6 → the sheet
    const outcome = decide(sign(6), packOf({ tickets: [ticketOf({ entries: 6, used: 1 })], scans }), [ownRow(1, 2000)]);
    expect(outcome).toMatchObject({ kind: "entry_sheet", used: 4, allowance: 6 });
  });

  it("answers all entries used when the combined count reaches the allowance, newest admission first", () => {
    const scans: EventPackScan[] = [
      { ticket: TICKET, entries: 1, at: "2026-12-31T21:30:00Z", gate: "Puerta B", staff: "b@hand.test" },
      { ticket: TICKET, entries: 2, at: "2026-12-31T22:00:00Z", gate: null, staff: null },
    ];
    const outcome = decide(sign(3), packOf({ tickets: [ticketOf({ entries: 3 })], scans }), [ownRow(1, Date.parse("2026-12-31T21:00:00Z"))]);
    expect(outcome).toMatchObject({ kind: "all_used", used: 4, allowance: 3 });
    if (outcome.kind === "all_used") {
      expect(outcome.admissions.map((a) => [a.entries, a.own])).toEqual([[2, false], [1, false], [1, true]]);
      expect(outcome.admissions[0]?.at).toBe(Date.parse("2026-12-31T22:00:00Z"));
    }
  });

  it("trusts the smaller allowance when the pack and the signed QR disagree — the safe lie admits less", () => {
    // pack says 2, the QR signed 4, one already used: the smaller allowance leaves one.
    const outcome = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 2 })] }), [ownRow(1, 1000)]);
    expect(outcome).toMatchObject({ kind: "admitted", allowance: 2, used: 2 });
  });

  it("opens the entry sheet only with two or more entries left", () => {
    // one left (3 of 4 used): admits on scan, "last entry"
    expect(decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 3 })] }))).toMatchObject({ kind: "admitted", used: 4 });
    // two and three left: the sheet
    expect(decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 2 })] }))).toMatchObject({ kind: "entry_sheet", used: 2 });
    expect(decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }))).toMatchObject({ kind: "entry_sheet", used: 1 });
    // the pack's used plus this device's own reaches the allowance: all used
    expect(decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 3 })] }), [ownRow(1, 1000)])).toMatchObject({ kind: "all_used", used: 4 });
  });
});

describe("decideScan, step 6: not in the pack", () => {
  it("answers amber with the allowance from the signed QR and the used count from this device alone", () => {
    expect(decide(sign(4), packOf(), [ownRow(1, 1000)])).toEqual({
      kind: "not_in_pack",
      ticketId: TICKET,
      eventId: EVENT,
      used: 1,
      allowance: 4,
    });
  });

  it("still answers all entries used when this device's own admissions reached the signed allowance", () => {
    const outcome = decide(sign(2), packOf(), [ownRow(1, 1000), ownRow(1, 2000)]);
    expect(outcome).toMatchObject({ kind: "all_used", used: 2, allowance: 2, info: null });
    if (outcome.kind === "all_used") expect(outcome.admissions.every((a) => a.own)).toBe(true);
  });
});

describe("syncedAt on the own rows (3.4's ladder rule: a row counts from the pack OR the queue, never both)", () => {
  it("a synced own row no longer counts — the pack's scans carry it (the door ships every admission)", () => {
    // One-entry ticket: the unsynced row uses it up (all_used), the synced one does not.
    expect(decide(sign(1), packOf({ tickets: [ticketOf()] }), [ownRow(1, 1000)])).toMatchObject({ kind: "all_used" });
    expect(decide(sign(1), packOf({ tickets: [ticketOf()] }), [ownRow(1, 1000, "Puerta A", 900)])).toMatchObject({
      kind: "admitted",
      used: 1,
    });
  });

  it("the red screens' list drops synced own rows the same way (the pack's list carries them)", () => {
    const pack = packOf({ tickets: [ticketOf({ entries: 1 })] });
    const synced = ownRow(1, 2000, "Puerta A", 1500);
    const unsynced = ownRow(1, 1000);
    const outcome = decide(sign(1), pack, [synced, unsynced]);
    // The unsynced row alone decides (used 1 = the allowance) and alone rides the list.
    expect(outcome).toMatchObject({ kind: "all_used", used: 1 });
    if (outcome.kind === "all_used") {
      expect(outcome.admissions).toEqual([{ at: 1000, gate: "Puerta A", staff: "staff@hand.test", entries: 1, own: true }]);
    }
  });

  it("step 6 keeps the WHOLE log — a ticket the pack cannot vouch for has no pack scans to carry its history", () => {
    // The phantom ticket's only record is this phone's log, synced or not: the count stays.
    expect(decide(sign(2), packOf(), [ownRow(1, 1000, "Puerta A", 900)])).toMatchObject({
      kind: "not_in_pack",
      used: 1,
      allowance: 2,
    });
  });
});

describe("admitFromSheet (SCN-21/22/23/24)", () => {
  it("admits the chosen count within what the scanner believes is left", () => {
    const sheet = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }));
    if (sheet.kind !== "entry_sheet") throw new Error("expected a sheet");
    expect(admitFromSheet(sheet, 2)).toMatchObject({ kind: "admitted", admitted: 2, used: 3, allowance: 4, notInPack: false });
    expect(admitFromSheet(sheet, 3)).toMatchObject({ kind: "admitted", admitted: 3, used: 4 });
  });

  it("refuses a count outside the sheet's bounds", () => {
    const sheet = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }));
    if (sheet.kind !== "entry_sheet") throw new Error("expected a sheet");
    expect(() => admitFromSheet(sheet, 0)).toThrow(RangeError);
    expect(() => admitFromSheet(sheet, 4)).toThrow(RangeError);
  });

  it("carries the amber flag when the pack could not vouch for the ticket", () => {
    const amber = decide(sign(1), packOf());
    if (amber.kind !== "not_in_pack") throw new Error("expected amber");
    expect(admitFromSheet(amber, 1)).toMatchObject({ kind: "admitted", notInPack: true, info: null, used: 1, allowance: 1 });
  });
});

describe("toScanRecord (SCN-07)", () => {
  const context = { id: "id-1", scannedAt: 1000, gate: "Puerta A", staff: "staff@hand.test", deviceId: "device-1" };

  it("writes the full row of an admission: the chosen count, the gate, the staff member, the device", () => {
    const sheet = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }));
    if (sheet.kind !== "entry_sheet") throw new Error("expected a sheet");
    expect(toScanRecord(admitFromSheet(sheet, 2), context)).toEqual({
      id: "id-1",
      scannedAt: 1000,
      outcome: "admitted",
      ticketId: TICKET,
      eventId: EVENT,
      entries: 2,
      allowance: 4,
      notInPack: false,
      gate: "Puerta A",
      staff: "staff@hand.test",
      deviceId: "device-1",
    });
  });

  it("writes a cancelled sheet as a read that admitted nobody, and red reads without a ticket", () => {
    expect(toScanRecord({ kind: "cancelled", ticketId: TICKET, eventId: EVENT, allowance: 4 }, context)).toMatchObject({
      outcome: "cancelled", entries: 0, ticketId: TICKET, allowance: 4,
    });
    expect(toScanRecord({ kind: "forged" }, context)).toMatchObject({ outcome: "forged", ticketId: null, entries: 0, allowance: null });
    expect(toScanRecord({ kind: "voided", ticketId: TICKET, eventId: EVENT, allowance: 4, info: { typeName: "General", holder: "Ana", perk: null }, admissions: [] }, context)).toMatchObject({
      outcome: "voided", entries: 0,
    });
  });

  it("pins that the sheet outcomes must resolve before the log: reaching toScanRecord throws", () => {
    const sheet = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }));
    if (sheet.kind !== "entry_sheet") throw new Error("expected a sheet");
    expect(() => toScanRecord(sheet, context)).toThrow();
    const amber = decide(sign(1), packOf());
    if (amber.kind !== "not_in_pack") throw new Error("expected amber");
    expect(() => toScanRecord(amber, context)).toThrow();
  });
});

describe("decideLookupTicket (3.5, SCN-09: the picked match's ladder)", () => {
  it("opens the sheet for a ticket with exactly ONE entry left — picking never admits, the tap does", () => {
    const outcome = decideLookupTicket(packOf({ tickets: [ticketOf({ entries: 4, used: 3 })] }), TICKET, []);
    expect(outcome).toMatchObject({ kind: "entry_sheet", used: 3, allowance: 4, info: { typeName: "General", holder: "Ana" } });
  });

  it("opens the sheet for a group pass, counting the pack's truth and this device's unsynced rows", () => {
    const scans: EventPackScan[] = [
      { ticket: TICKET, entries: 2, at: "2026-12-31T22:00:00Z", gate: "Puerta B", staff: "other@hand.test" },
    ];
    const outcome = decideLookupTicket(packOf({ tickets: [ticketOf({ entries: 6, used: 1 })], scans }), TICKET, [ownRow(1, 1000)]);
    // The same arithmetic the camera's ladder uses: 1 maintained + 2 pack scan + 1 own.
    expect(outcome).toMatchObject({ kind: "entry_sheet", used: 4, allowance: 6 });
  });

  it("answers a fully-used match its own red, with the when-where-by-whom list", () => {
    const outcome = decideLookupTicket(packOf({ tickets: [ticketOf({ entries: 4, used: 3 })] }), TICKET, [ownRow(1, 1000)]);
    expect(outcome).toMatchObject({ kind: "all_used", used: 4, allowance: 4, info: { holder: "Ana" } });
    if (outcome.kind === "all_used") expect(outcome.admissions).toHaveLength(1);
  });

  it("answers a voided match its own red, before counting entries — the ladder's outcomes re-used", () => {
    const outcome = decideLookupTicket(packOf({ tickets: [ticketOf({ entries: 4, voided: true })] }), TICKET, []);
    expect(outcome).toMatchObject({ kind: "voided", allowance: 4, info: { holder: "Ana" } });
  });

  it("throws when the ticket is not in the pack — a match is in the pack by construction (the pin)", () => {
    expect(() => decideLookupTicket(packOf({ tickets: [ticketOf()] }), TICKET, [])).not.toThrow();
    expect(() => decideLookupTicket(packOf(), TICKET, [])).toThrow(TypeError);
  });
});

describe("usedBelief (the ladder's own count, one reader one rule)", () => {
  it("counts the pack's maintained used + the pack's scans + this device's unsynced rows", () => {
    const scans: EventPackScan[] = [
      { ticket: TICKET, entries: 2, at: "2026-12-31T22:00:00Z", gate: null, staff: null },
    ];
    const pack = packOf({ tickets: [ticketOf({ entries: 6, used: 1 })], scans });
    expect(usedBelief(pack, TICKET, [ownRow(1, 1000)])).toBe(4);
    // A synced own row is the pack's to count, never twice.
    expect(usedBelief(pack, TICKET, [ownRow(1, 1000, "Puerta A", 900)])).toBe(3);
  });

  it("falls to this device's whole log for a ticket the pack cannot vouch for (step 6's world)", () => {
    expect(usedBelief(packOf(), TICKET, [ownRow(1, 1000, "Puerta A", 900), ownRow(1, 2000)])).toBe(2);
  });
});

describe("toScanRecord, the manual admission (3.5 decision 2)", () => {
  const context = { id: "id-1", scannedAt: 1000, gate: "Puerta A", staff: "staff@hand.test", deviceId: "device-1" };
  const manualContext = { ...context, manual: true };
  const sheet = decide(sign(4), packOf({ tickets: [ticketOf({ entries: 4, used: 1 })] }));
  if (sheet.kind !== "entry_sheet") throw new Error("fixture: expected a sheet");

  it("carries the enum's own word for a lookup's admission, with its count and ticket", () => {
    expect(toScanRecord(admitFromSheet(sheet, 2), manualContext)).toMatchObject({
      outcome: "manual_admitted",
      entries: 2,
      ticketId: TICKET,
      eventId: EVENT,
      allowance: 4,
      gate: "Puerta A",
      staff: "staff@hand.test",
    });
  });

  it("never rides the amber flag — a lookup match is in the pack by construction", () => {
    expect(toScanRecord(admitFromSheet(sheet, 3), manualContext).notInPack).toBe(false);
  });

  it("keeps the camera's words when the flag is absent — a typed code writes the camera's record", () => {
    expect(toScanRecord(admitFromSheet(sheet, 2), context).outcome).toBe("admitted");
  });

  it("keeps the amber flag on the camera's own not-in-pack admission while the manual word stays clean", () => {
    const amber = decide(sign(1), packOf());
    if (amber.kind !== "not_in_pack") throw new Error("expected amber");
    expect(toScanRecord(admitFromSheet(amber, 1), context)).toMatchObject({ outcome: "admitted", notInPack: true });
  });
});
