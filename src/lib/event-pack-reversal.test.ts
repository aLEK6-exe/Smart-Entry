import { describe, expect, it } from "vitest";
import { readEventPack, writeEventPack } from "./event-pack";

const EVENT = "00000000-0000-0000-0000-00000000e201";
const ORG = "00000000-0000-0000-0000-00000000e202";
const TYPE = "00000000-0000-0000-0000-00000000e203";
const ORDER = "00000000-0000-0000-0000-00000000e204";
const TICKET = "00000000-0000-0000-0000-00000000e205";
const SCAN = "00000000-0000-0000-0000-00000000e206";
const REVERSAL = "00000000-0000-0000-0000-00000000e207";
const OTHER = "00000000-0000-0000-0000-00000000e208";
const AT = "2026-12-01T12:00:00.000Z";

function fixture() {
  return {
    version: 2,
    created_at: "2026-12-01T12:01:00.000Z",
    event: { id: EVENT, org: ORG, org_name: "Test Org", title: "Test Event", starts_at: AT, ends_at: "2026-12-02T12:00:00.000Z", timezone: "America/Asuncion" },
    keys: [],
    types: [{ id: TYPE, name: "General", perk: null }],
    tickets: [{ id: TICKET, order: ORDER, order_ref: "TEST01", type: TYPE, holder: "Test Attendee", entries: 5, used: 0, voided: false }],
    scans: [{ id: SCAN, ticket: TICKET, entries: 3, at: AT, gate: "Gate A", staff: null }],
    reversals: [{ id: REVERSAL, scan_id: SCAN, at: "2026-12-01T12:00:20.000Z" }],
  };
}

function read(body: unknown) {
  return readEventPack(JSON.stringify(body));
}

describe("SCN-14 reversal-aware event packs", () => {
  it("reads a valid version 2 pack", () => {
    expect(read(fixture())).toMatchObject({ version: 2, reversals: [{ id: REVERSAL, scanId: SCAN }] });
  });

  it("preserves original group-pass admission counts", () => {
    expect(read(fixture())?.scans[0]?.entries).toBe(3);
  });

  it("round-trips the reversal ledger", () => {
    const pack = read(fixture());
    if (pack === null) throw new Error("Expected valid pack");
    expect(readEventPack(writeEventPack(pack))).toEqual(pack);
  });

  it("preserves version 1 compatibility", () => {
    const { reversals, ...body } = fixture();
    expect(reversals).toHaveLength(1);
    const legacy = { ...body, version: 1, scans: [{ ticket: TICKET, entries: 3, at: AT, gate: null, staff: null }] };
    expect(read(legacy)).toMatchObject({ version: 1 });
  });

  it("rejects reversals in a version 1 pack", () => {
    expect(read({ ...fixture(), version: 1 })).toBeNull();
  });

  it("rejects unsupported future versions", () => {
    expect(read({ ...fixture(), version: 3 })).toBeNull();
  });

  it("accepts an empty reversal ledger", () => {
    expect(read({ ...fixture(), reversals: [] })?.reversals).toEqual([]);
  });

  it("requires the reversal ledger in version 2", () => {
    expect(read({ ...fixture(), reversals: undefined })).toBeNull();
  });

  it.each([null, {}, "invalid", 123])("rejects malformed reversal lists: %s", (reversals) => {
    expect(read({ ...fixture(), reversals })).toBeNull();
  });

  it("requires an admission id in version 2", () => {
    const body = fixture();
    expect(read({ ...body, scans: body.scans.map((scan) => ({ ...scan, id: undefined })) })).toBeNull();
  });

  it("rejects duplicate admission ids", () => {
    const body = fixture();
    expect(read({ ...body, scans: [...body.scans, ...body.scans] })).toBeNull();
  });

  it("rejects a reversal of a nonexistent admission", () => {
    expect(read({ ...fixture(), reversals: [{ id: REVERSAL, scan_id: OTHER, at: AT }] })).toBeNull();
  });

  it("rejects repeated reversal of one admission", () => {
    const body = fixture();
    expect(read({ ...body, reversals: [...body.reversals, { id: OTHER, scan_id: SCAN, at: AT }] })).toBeNull();
  });

  it("rejects duplicate reversal ids across different admissions", () => {
    const body = fixture();
    const extraScans = body.scans.map((scan) => ({ ...scan, id: OTHER }));
    expect(read({ ...body, scans: [...body.scans, ...extraScans], reversals: [...body.reversals, { id: REVERSAL, scan_id: OTHER, at: AT }] })).toBeNull();
  });

  it("rejects a reversal id matching its original scan id", () => {
    expect(read({ ...fixture(), reversals: [{ id: SCAN, scan_id: SCAN, at: AT }] })).toBeNull();
  });

  it("rejects a reversal of an unidentified ticket", () => {
    const body = fixture();
    expect(read({ ...body, scans: body.scans.map((scan) => ({ ...scan, ticket: null })) })).toBeNull();
  });

  it("rejects malformed reversal timestamps", () => {
    expect(read({ ...fixture(), reversals: [{ id: REVERSAL, scan_id: SCAN, at: "not-a-date" }] })).toBeNull();
  });

  it("rejects malformed reversal UUIDs", () => {
    expect(read({ ...fixture(), reversals: [{ id: "bad-id", scan_id: SCAN, at: AT }] })).toBeNull();
  });

  it("rejects noncanonical uppercase reversal UUIDs", () => {
    expect(read({ ...fixture(), reversals: [{ id: REVERSAL.toUpperCase(), scan_id: SCAN, at: AT }] })).toBeNull();
  });
});
