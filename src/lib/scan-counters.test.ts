// 3.5 Part 2: tests of the counters (src/lib/scan-counters.ts) — the phone's honest belief in
// entries: the overall line (the pack's scans + this device's unsynced rows), the per-type
// lines (scans mapped ticket → type through the pack), and this staff member's own count.

import { describe, expect, it } from "vitest";
import type { EventPack, EventPackScan, EventPackTicket } from "@/lib/event-pack";
import { countersOf } from "@/lib/scan-counters";
import type { ScanRecord } from "@/lib/scan-decision";

const EVENT = "11111111-1111-4111-8111-111111111111";
const ORDER = "33333333-3333-4333-8333-333333333333";
const GENERAL = "22222222-2222-4222-8222-222222222222";
const VIP = "55555555-5555-4555-8555-555555555555";
const T1 = "3f2b8c1d-9a4e-4b7f-8c3d-2e1a0b9c8d7e";
const T2 = "44444444-4444-4444-8444-444444444444";

function ticket(id: string, partial: Partial<EventPackTicket> = {}): EventPackTicket {
  return { id, order: ORDER, orderRef: null, type: GENERAL, holder: "Ana", entries: 1, used: 0, voided: false, ...partial };
}

function scan(partial: Partial<EventPackScan> = {}): EventPackScan {
  return { ticket: T1, entries: 1, at: "2026-12-31T22:00:00Z", gate: "Puerta A", staff: "staff@hand.test", ...partial };
}

function ownRow(partial: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id: "own-1",
    scannedAt: 1000,
    outcome: "admitted",
    ticketId: T1,
    eventId: EVENT,
    entries: 1,
    allowance: 4,
    notInPack: false,
    gate: "Puerta A",
    staff: "staff@hand.test",
    deviceId: "device-1",
    ...partial,
  };
}

function packOf(partial: { tickets?: EventPackTicket[]; scans?: EventPackScan[] } = {}): EventPack {
  return {
    version: 1,
    createdAt: "2026-11-23T12:00:00Z",
    event: { id: EVENT, org: "55555555-5555-4555-8555-555555555555", orgName: "Org", title: "Fiesta", startsAt: "2026-12-31T21:00:00Z", endsAt: "2027-01-01T05:00:00Z", timezone: "America/Asuncion" },
    keys: [],
    types: [
      { id: GENERAL, name: "General", perk: null },
      { id: VIP, name: "VIP", perk: "bebida incluida" },
    ],
    tickets: partial.tickets ?? [ticket(T1, { entries: 10 }), ticket(T2, { type: VIP, entries: 2 })],
    scans: partial.scans ?? [],
  };
}

describe("countersOf (the phone's honest belief, SCN-10)", () => {
  it("counts the overall line from the pack's scans plus this device's unsynced rows — never a synced row twice", () => {
    const pack = packOf({ scans: [scan({ entries: 2 })] });
    // One unsynced own admission of 1: 2 + 1 = 3 of 12.
    expect(countersOf(pack, [ownRow()], "staff@hand.test")).toMatchObject({ admitted: 3, total: 12 });
    // The same row SYNCED is the pack's to count (the door ships every admission): still 2.
    expect(countersOf(pack, [ownRow({ syncedAt: 900 })], "staff@hand.test")).toMatchObject({ admitted: 2 });
  });

  it("counts an admission the pack cannot map to a ticket in the overall line, but in no type's — the honest nowhere-else", () => {
    const pack = packOf({ scans: [scan({ ticket: null, entries: 2 })] });
    const counters = countersOf(pack, [ownRow({ ticketId: "99999999-9999-4999-8999-999999999999" })], "staff@hand.test");
    expect(counters.admitted).toBe(3); // 2 unmappable + 1 own stranger
    expect(counters.byType.map((type) => [type.name, type.admitted])).toEqual([
      ["General", 0],
      ["VIP", 0],
    ]);
  });

  it("maps scans and own rows to types through the pack's own tickets, in the pack's type order", () => {
    const pack = packOf({
      scans: [
        scan({ ticket: T1, entries: 2 }), // General
        scan({ ticket: T2, entries: 1, staff: "other@hand.test" }), // VIP
      ],
    });
    const counters = countersOf(pack, [ownRow({ ticketId: T2, entries: 1 })], "staff@hand.test");
    expect(counters.byType).toEqual([
      { typeId: GENERAL, name: "General", admitted: 2, total: 10 },
      { typeId: VIP, name: "VIP", admitted: 2, total: 2 },
    ]);
  });

  it("counts this staff member's own: the pack's scans signed by this e-mail plus every unsynced row on this device", () => {
    const pack = packOf({
      scans: [
        scan({ ticket: T1, entries: 2, staff: "staff@hand.test" }),
        scan({ ticket: T2, entries: 1, staff: "other@hand.test" }),
        scan({ ticket: null, entries: 1, staff: "staff@hand.test" }),
      ],
    });
    // Own = the pack's scans signed by THIS e-mail (2 on T1 + 1 unmappable = 3) + this
    // device's still-unsynced rows (1) = 4; the other staff member's single admission is
    // theirs, and the phone does not claim it.
    expect(countersOf(pack, [ownRow()], "staff@hand.test").own).toBe(4);
    expect(countersOf(pack, [], "other@hand.test").own).toBe(1);
  });

  it("claims nothing from the pack when the phone does not know its e-mail — offline, its own rows only", () => {
    const pack = packOf({ scans: [scan({ entries: 2 })] });
    expect(countersOf(pack, [], null).own).toBe(0);
    expect(countersOf(pack, [ownRow()], null).own).toBe(1);
  });

  it("sums the totals from the pack's own tickets, type by type", () => {
    const counters = countersOf(packOf(), [], "staff@hand.test");
    expect(counters.total).toBe(12);
    expect(counters.byType.map((type) => type.total)).toEqual([10, 2]);
  });
});
