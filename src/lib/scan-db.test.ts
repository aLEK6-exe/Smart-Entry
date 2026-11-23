import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addScan, admittedEntries, clearScans, countScans, markSynced, readPack, recentScans, savePack, scansForTicket, unsyncedScans } from "@/lib/scan-db";
import type { ScanRecord } from "@/lib/scan-decision";

function row(id: string, scannedAt: number, ticketId: string | null, entries: number): ScanRecord {
  return {
    id,
    scannedAt,
    outcome: entries > 0 ? "admitted" : "all_used",
    ticketId,
    eventId: ticketId === null ? null : "event",
    entries,
    allowance: ticketId === null ? null : 4,
    notInPack: false,
    gate: "Puerta A",
    staff: "staff@hand.test",
    deviceId: "device-1",
  };
}

beforeEach(async () => {
  await clearScans();
});

describe("scan log", () => {
  it("sums admitted entries per ticket and ignores rejected reads", async () => {
    await addScan(row("1", 100, "t1", 1));
    await addScan(row("2", 200, "t1", 1));
    await addScan(row("3", 300, "t1", 0));
    await addScan(row("4", 400, "t2", 1));
    expect(await admittedEntries("t1")).toBe(2);
    expect(await admittedEntries("t2")).toBe(1);
    expect(await admittedEntries("nobody")).toBe(0);
  });

  it("returns the device's whole log for one ticket, and nothing for the rest", async () => {
    await addScan(row("1", 100, "t1", 2));
    await addScan(row("2", 200, "t1", 0));
    await addScan(row("3", 300, "t2", 1));
    const rows = await scansForTicket("t1");
    expect(rows.map((r) => r.id)).toEqual(["1", "2"]);
    expect(rows[0]).toMatchObject({ entries: 2, gate: "Puerta A", staff: "staff@hand.test", deviceId: "device-1" });
    expect(await scansForTicket("nobody")).toEqual([]);
  });

  it("stores scans without a ticket (forged codes) and counts everything", async () => {
    await addScan(row("1", 100, null, 0));
    await addScan(row("2", 200, "t1", 1));
    expect(await countScans()).toBe(2);
  });

  it("returns the most recent scans first, up to the limit", async () => {
    await addScan(row("a", 100, "t1", 1));
    await addScan(row("b", 300, "t1", 1));
    await addScan(row("c", 200, "t1", 1));
    expect((await recentScans(2)).map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("refuses to overwrite an existing scan id", async () => {
    await addScan(row("dup", 100, "t1", 1));
    await expect(addScan(row("dup", 200, "t1", 1))).rejects.toThrow();
    expect(await countScans()).toBe(1);
  });
});

describe("packs store", () => {
  it("saves a pack and reads it back byte-identical, with the download time", async () => {
    const text = '{"version":1,"tickets":[]}';
    await savePack("ev-1", text);
    const stored = await readPack("ev-1");
    expect(stored).not.toBeNull();
    expect(stored?.text).toBe(text);
    expect(typeof stored?.savedAt).toBe("number");
  });

  it("answers null for an event with no pack", async () => {
    expect(await readPack("nobody")).toBeNull();
  });

  it("replaces the pack of the same event and keeps the others", async () => {
    await savePack("ev-2", "first");
    await savePack("ev-3", "other event");
    await savePack("ev-2", "second");
    expect((await readPack("ev-2"))?.text).toBe("second");
    expect((await readPack("ev-3"))?.text).toBe("other event");
  });

  it("is not the scans log: clearing scans keeps packs, saving packs adds no scans", async () => {
    await addScan(row("s1", 100, "t1", 1));
    await savePack("ev-4", "{}");
    await clearScans();
    expect(await countScans()).toBe(0);
    expect((await readPack("ev-4"))?.text).toBe("{}");
  });
});

describe("syncedAt, the sync's own marks (3.4 Part 2)", () => {
  it("reads the whole log as pending before any mark — a row with no field (pre-3.4) and a row with null both wait", async () => {
    // row() writes no syncedAt at all, exactly the shape rows written before 3.4 carry.
    await addScan(row("1", 100, "t1", 1));
    await addScan({ ...row("2", 200, "t1", 1), syncedAt: null });
    await addScan({ ...row("3", 300, "t1", 1), syncedAt: 500 });
    expect((await unsyncedScans()).map((r) => r.id)).toEqual(["1", "2"]);
  });

  it("marks only the ids it is given, and the rows keep everything else they carry", async () => {
    await addScan(row("1", 100, "t1", 1));
    await addScan(row("2", 200, "t1", 0));
    await markSynced(["1"], 900);
    const pending = await unsyncedScans();
    expect(pending.map((r) => r.id)).toEqual(["2"]);
    const rows = await scansForTicket("t1");
    expect(rows.find((r) => r.id === "1")).toMatchObject({ syncedAt: 900, entries: 1, gate: "Puerta A", staff: "staff@hand.test", deviceId: "device-1" });
    expect(rows.find((r) => r.id === "2")?.syncedAt).toBeUndefined();
  });

  it("skips ids that no longer exist (a Clear ran between the read and the mark)", async () => {
    await addScan(row("1", 100, "t1", 1));
    await markSynced(["1", "gone"], 900);
    expect(await countScans()).toBe(1);
    expect((await unsyncedScans()).map((r) => r.id)).toEqual([]);
  });

  it("marks a whole batch in one call — the door confirmed all of them", async () => {
    await addScan(row("1", 100, "t1", 1));
    await addScan(row("2", 200, "t2", 1));
    await addScan(row("3", 300, null, 0));
    await markSynced(["1", "2", "3"], 900);
    expect(await unsyncedScans()).toEqual([]);
    expect(await countScans()).toBe(3);
  });
});
