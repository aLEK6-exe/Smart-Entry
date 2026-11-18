import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { addScan, admittedEntries, clearScans, countScans, recentScans } from "@/lib/scan-db";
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
