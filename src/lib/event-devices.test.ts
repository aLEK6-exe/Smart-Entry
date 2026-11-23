// 3.5 Part 3: tests of the devices panel's pure half (src/lib/event-devices.ts) — the skeptical
// reader, the banner's staleness rule and the short id. No I/O here; the page's loader and the
// database's own policies are the other halves (event-devices-sql.test.ts pins them against
// drift).

import { describe, expect, it } from "vitest";
import {
  isStaleDevice,
  readDeviceRows,
  shortDeviceId,
  staleDeviceCount,
  type EventDevice,
} from "./event-devices";

const D1 = "00000000-0000-0000-0000-00000000d111";
const D2 = "00000000-0000-0000-0000-00000000d222";
const U1 = "00000000-0000-0000-0000-00000000e111";
const U2 = "00000000-0000-0000-0000-00000000e222";

const NOW = Date.parse("2026-12-03T18:00:00Z");
const MINUTES = 30;

function device(overrides: Partial<EventDevice> = {}): EventDevice {
  return {
    deviceId: D1,
    userId: U1,
    gate: "Puerta A",
    lastSyncAt: "2026-12-03T17:59:00Z", // one minute before NOW: fresh
    pendingScans: 0,
    ...overrides,
  };
}

describe("readDeviceRows (all-or-nothing)", () => {
  it("reads the table's own row: both uuids, the gate, the clock and the phone's report", () => {
    const rows = readDeviceRows([
      {
        id: D1,
        user_id: U1,
        gate: "Puerta A",
        last_sync_at: "2026-12-03T17:59:00Z",
        pending_scans: 3,
      },
    ]);
    expect(rows).toEqual([
      {
        deviceId: D1,
        userId: U1,
        gate: "Puerta A",
        lastSyncAt: "2026-12-03T17:59:00Z",
        pendingScans: 3,
      },
    ]);
  });

  it("accepts the honest nulls: no gate, never synced", () => {
    const rows = readDeviceRows([
      { id: D1, user_id: U1, gate: null, last_sync_at: null, pending_scans: 0 },
    ]);
    expect(rows).toEqual([
      { deviceId: D1, userId: U1, gate: null, lastSyncAt: null, pendingScans: 0 },
    ]);
  });

  it("reads an empty gate as no gate, not as a wound", () => {
    const rows = readDeviceRows([
      { id: D1, user_id: U1, gate: "", last_sync_at: null, pending_scans: 0 },
    ]);
    expect(rows?.[0]?.gate).toBe(null);
  });

  it("refuses a non-array answer and a non-object row", () => {
    expect(readDeviceRows("no")).toBe(null);
    expect(readDeviceRows([null])).toBe(null);
    expect(readDeviceRows([42])).toBe(null);
  });

  it("refuses a wounded row, so a phone the panel forgot cannot quietly look fresh", () => {
    const good = { id: D1, user_id: U1, gate: null, last_sync_at: null, pending_scans: 0 };
    expect(readDeviceRows([{ ...good, id: "not-a-uuid" }])).toBe(null);
    expect(readDeviceRows([{ ...good, user_id: 7 }])).toBe(null);
    expect(readDeviceRows([{ ...good, gate: 5 }])).toBe(null);
    expect(readDeviceRows([{ ...good, last_sync_at: "yesterday, probably" }])).toBe(null);
    expect(readDeviceRows([{ ...good, last_sync_at: "" }])).toBe(null);
    expect(readDeviceRows([{ ...good, pending_scans: -1 }])).toBe(null);
    expect(readDeviceRows([{ ...good, pending_scans: 1.5 }])).toBe(null);
    expect(readDeviceRows([{ ...good, pending_scans: "0" }])).toBe(null);
  });

  it("a wounded row poisons the whole list, never just itself", () => {
    const good = { id: D2, user_id: U2, gate: "Puerta B", last_sync_at: "2026-12-03T17:59:00Z", pending_scans: 0 };
    const wounded = { id: "not-a-uuid", user_id: U1, gate: null, last_sync_at: null, pending_scans: 0 };
    expect(readDeviceRows([good, wounded])).toBe(null);
  });
});

describe("isStaleDevice (RPT-10's banner condition)", () => {
  it("pending > 0 is stale, whatever the clock says", () => {
    expect(isStaleDevice(device({ pendingScans: 1 }), NOW, MINUTES)).toBe(true);
    expect(isStaleDevice(device({ pendingScans: 12 }), NOW, MINUTES)).toBe(true);
  });

  it("a last sync older than the minutes is stale; a fresh one is not", () => {
    expect(isStaleDevice(device({ lastSyncAt: "2026-12-03T17:00:00Z" }), NOW, MINUTES)).toBe(true);
    expect(isStaleDevice(device({ lastSyncAt: "2026-12-03T17:59:00Z" }), NOW, MINUTES)).toBe(false);
  });

  it("the boundary is exact: exactly 30 minutes old is NOT older than 30", () => {
    // 18:00 minus exactly 30 minutes.
    expect(isStaleDevice(device({ lastSyncAt: "2026-12-03T17:30:00Z" }), NOW, MINUTES)).toBe(false);
    // One second past the boundary.
    expect(isStaleDevice(device({ lastSyncAt: "2026-12-03T17:29:59Z" }), NOW, MINUTES)).toBe(true);
  });

  it("a device that never synced is not fresh, and a clock that is not a clock neither", () => {
    expect(isStaleDevice(device({ lastSyncAt: null }), NOW, MINUTES)).toBe(true);
    expect(isStaleDevice(device({ lastSyncAt: "not a clock" }), NOW, MINUTES)).toBe(true);
  });
});

describe("staleDeviceCount (the banner's N)", () => {
  it("counts the stale ones only", () => {
    const devices: EventDevice[] = [
      device({ deviceId: D1, pendingScans: 2 }), // stale: pending
      device({ deviceId: D2, lastSyncAt: "2026-12-03T17:00:00Z" }), // stale: old clock
      device({ deviceId: "00000000-0000-0000-0000-00000000d333", lastSyncAt: "2026-12-03T17:59:00Z" }), // fresh
    ];
    expect(staleDeviceCount(devices, NOW, MINUTES)).toBe(2);
  });

  it("an empty roster counts zero, and the banner never shows a lying zero", () => {
    expect(staleDeviceCount([], NOW, MINUTES)).toBe(0);
  });
});

describe("shortDeviceId", () => {
  it("shows the first eight of the phone's uuid, the ticket conflict banner's own cut", () => {
    expect(shortDeviceId(D1)).toBe("00000000…");
  });
});
