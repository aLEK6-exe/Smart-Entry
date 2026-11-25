import { describe, expect, it } from "vitest";
import { decideLookupTicket, usedBelief, type ScanRecord } from "./scan-decision";
import type { EventPack } from "./event-pack";

const EVENT = "00000000-0000-0000-0000-00000000e301";
const TICKET = "00000000-0000-0000-0000-00000000e302";
const TYPE = "00000000-0000-0000-0000-00000000e303";
const SCAN = "00000000-0000-0000-0000-00000000e304";
const REVERSAL = "00000000-0000-0000-0000-00000000e305";
const OTHER = "00000000-0000-0000-0000-00000000e306";
const AT = "2026-12-01T12:00:00.000Z";

function pack(): EventPack {
  return {
    version: 2,
    createdAt: AT,
    event: { id: EVENT, org: "org", orgName: "Test Org", title: "Test Event", startsAt: AT, endsAt: "2026-12-02T12:00:00.000Z", timezone: "America/Asuncion" },
    keys: [],
    types: [{ id: TYPE, name: "General", perk: null }],
    tickets: [{ id: TICKET, order: "order", orderRef: "TEST01", type: TYPE, holder: "Test Guest", entries: 3, used: 0, voided: false }],
    scans: [{ id: SCAN, ticket: TICKET, entries: 3, at: AT, gate: "Gate A", staff: null }],
    reversals: [{ id: REVERSAL, scanId: SCAN, at: "2026-12-01T12:00:20.000Z" }],
  };
}

function local(overrides: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id: SCAN,
    scannedAt: Date.parse(AT),
    outcome: "admitted",
    ticketId: TICKET,
    eventId: EVENT,
    entries: 3,
    allowance: 3,
    notInPack: false,
    gate: "Gate A",
    staff: null,
    deviceId: "device",
    syncedAt: null,
    ...overrides,
  };
}

describe("SCN-14 reversal-aware admission ledger", () => {
  it("restores every entry of a reversed group admission", () => {
    expect(usedBelief(pack(), TICKET, [])).toBe(0);
  });

  it("preserves the original admission record", () => {
    const p = pack();
    usedBelief(p, TICKET, []);
    expect(p.scans).toHaveLength(1);
    expect(p.scans[0]?.entries).toBe(3);
  });

  it("counts an admission normally without a reversal", () => {
    expect(usedBelief({ ...pack(), reversals: [] }, TICKET, [])).toBe(3);
  });

  it("does not count a pending local copy of a reversed admission", () => {
    expect(usedBelief(pack(), TICKET, [local()])).toBe(0);
  });

  it("does not double-count a pending local copy of an active admission", () => {
    expect(usedBelief({ ...pack(), reversals: [] }, TICKET, [local()])).toBe(3);
  });

  it("does not reinstate a reversed synchronized admission", () => {
    expect(usedBelief(pack(), TICKET, [local({ syncedAt: Date.parse(AT) })])).toBe(0);
  });

  it("counts a new pending admission after a reversal", () => {
    expect(usedBelief(pack(), TICKET, [local({ id: OTHER, entries: 1 })])).toBe(1);
  });

  it("counts a new manual admission after a reversal", () => {
    expect(usedBelief(pack(), TICKET, [local({ id: OTHER, entries: 2, outcome: "manual_admitted" })])).toBe(2);
  });

  it("makes restored entries available through manual lookup", () => {
    expect(decideLookupTicket(pack(), TICKET, [])).toMatchObject({ kind: "entry_sheet", used: 0, allowance: 3 });
  });

  it("preserves the voided ticket restriction after undo", () => {
    const p = pack();
    p.tickets = p.tickets.map((ticket) => ({ ...ticket, voided: true }));
    expect(decideLookupTicket(p, TICKET, [])).toMatchObject({ kind: "voided", admissions: [] });
  });

  it("excludes reversed records from active admission history", () => {
    const result = decideLookupTicket(pack(), TICKET, [local(), local({ id: OTHER })]);
    expect(result.kind).toBe("all_used");
    if (result.kind !== "all_used") throw new Error("Expected all_used");
    expect(result.admissions).toHaveLength(1);
    expect(result.admissions[0]?.own).toBe(true);
    expect(result.used).toBe(3);
  });

  it("does not duplicate active admission history during synchronization", () => {
    const result = decideLookupTicket({ ...pack(), reversals: [] }, TICKET, [local()]);
    expect(result.kind).toBe("all_used");
    if (result.kind !== "all_used") throw new Error("Expected all_used");
    expect(result.admissions).toHaveLength(1);
    expect(result.admissions[0]?.own).toBe(false);
  });

  it("does not subtract the same admission twice", () => {
    const p = pack();
    const duplicate = { id: OTHER, scanId: SCAN, at: AT };
    p.reversals = [...(p.reversals ?? []), duplicate];
    expect(usedBelief(p, TICKET, [])).toBe(0);
  });

  it("preserves legacy version 1 admission counting", () => {
    expect(usedBelief({ ...pack(), version: 1, reversals: undefined }, TICKET, [])).toBe(3);
  });
});
