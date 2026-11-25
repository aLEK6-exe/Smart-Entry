// 3.4 Part 2: tests of the sync engine (src/lib/scan-sync.ts) — the grouping (two events →
// two door calls), the failure discipline (a failure anywhere leaves the queue untouched and
// the pack unrewritten), the merge (append / void / dedupe / parse failure → the old pack),
// the routes' pure halves (the request shape and the door's error mapping), and the batch
// cap the door pinned in its own header. The cycle's I/O arrives as fakes through the same
// ports the shell injects, so these tests drive the real rules without a browser.

import { describe, expect, it } from "vitest";
import { readEventPack, writeEventPack, type EventPack } from "@/lib/event-pack";
import type { ScanRecord } from "@/lib/scan-decision";
import {
  groupUnsyncedByEvent,
  mergeConflicts,
  mergePackDelta,
  parseSince,
  readDeltaAnswer,
  readSyncAlerts,
  readSyncAnswer,
  readSyncRequest,
  resolveConflicts,
  runSyncCycle,
  scanDoorStatus,
  SYNC_BATCH_MAX,
  toSyncRow,
  type DeltaDoorAnswer,
  type SyncCyclePorts,
} from "@/lib/scan-sync";

const DEVICE = "00000000-0000-0000-0000-00000000d001";
const EV1 = "11111111-1111-4111-8111-111111111111";
const EV2 = "22222222-2222-4222-8222-222222222222";
const T1 = "00000000-0000-0000-0000-0000000000a1";
const T2 = "00000000-0000-0000-0000-0000000000a2";
const ORDER = "00000000-0000-0000-0000-0000000000b1";
const TYPE = "00000000-0000-0000-0000-0000000000c1";
const ORG = "00000000-0000-0000-0000-0000000000e1";
const SCAN1 = "00000000-0000-0000-0000-0000000000f1";
const SCAN2 = "00000000-0000-0000-0000-0000000000f2";
// The queue's rows carry REAL scan ids (the phone mints uuids), because the door's answer
// names them back and the skeptical reader vouches for uuids only.
const R1 = "00000000-0000-0000-0000-000000000011";
const R2 = "00000000-0000-0000-0000-000000000012";
const R3 = "00000000-0000-0000-0000-000000000013";
const rowId = (index: number) => `00000000-0000-0000-0000-${String(index).padStart(12, "0")}`;

function row(id: string, partial: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id,
    scannedAt: 1000,
    outcome: "admitted",
    ticketId: T1,
    eventId: EV1,
    entries: 1,
    allowance: 1,
    notInPack: false,
    gate: "Puerta A",
    staff: "staff@hand.test",
    deviceId: DEVICE,
    ...partial,
  };
}

/** The rows are `unknown` on purpose: several call sites feed WOUNDED bodies (a string where
 *  the door says boolean, a scan without its id) and the reader must refuse them — the
 *  helper types the wire, not the door's promise. */
function syncAnswer(scans: Array<{ id: string; stored?: unknown; over_limit?: unknown }>): string {
  return JSON.stringify({
    next: "2026-12-02T12:01:00Z",
    scans: scans.map((scan) => ({ id: scan.id, stored: scan.stored ?? true, over_limit: scan.over_limit ?? false })),
  });
}

function deltaAnswer(next: string, partial: { tickets?: unknown[]; voided?: unknown[]; scans?: unknown[] } = {}): string {
  return JSON.stringify({
    next,
    tickets: partial.tickets ?? [],
    voided: partial.voided ?? [],
    scans: partial.scans ?? [],
  });
}

/** A pack the skeptical reader vouches for, as the store keeps it (raw wire text). */
function packText(createdAt: string, partial: { tickets?: unknown[]; scans?: unknown[] } = {}): string {
  return JSON.stringify({
    version: 1,
    created_at: createdAt,
    event: {
      id: EV1,
      org: ORG,
      org_name: "Hand Org",
      title: "Hand Both",
      starts_at: "2026-12-05T23:00:00Z",
      ends_at: "2026-12-06T06:00:00Z",
      timezone: "America/Asuncion",
    },
    keys: [],
    types: [{ id: TYPE, name: "General", perk: null }],
    tickets:
      partial.tickets ?? [
        { id: T1, order: ORDER, type: TYPE, holder: "Ana", entries: 1, used: 0, voided: false },
      ],
    scans: partial.scans ?? [],
  });
}

type Harness = {
  calls: {
    upload: Array<{ event: string; gate: string; rows: Record<string, unknown>[]; pending: number }>;
    delta: Array<{ event: string; since: string | null }>;
    saved: Array<{ event: string; text: string }>;
    marks: Array<{ ids: string[]; at: number }>;
  };
  ports: SyncCyclePorts;
};

function harness(options: {
  queue?: ScanRecord[];
  currentEvent?: string | null;
  packTexts?: Record<string, string | null>;
  upload?: (event: string, gate: string, rows: Record<string, unknown>[], pending: number) => Promise<string>;
  delta?: (event: string, since: string | null) => Promise<string>;
} = {}): Harness {
  const calls: Harness["calls"] = { upload: [], delta: [], saved: [], marks: [] };
  let queue = [...(options.queue ?? [])];
  const ports: SyncCyclePorts = {
    device: DEVICE,
    currentEvent: options.currentEvent ?? null,
    gateOf: () => "Puerta A",
    unsynced: () => Promise.resolve([...queue]),
    upload:
      options.upload ??
      ((event, gate, rows, pending) => {
        calls.upload.push({ event, gate, rows, pending });
        return Promise.resolve(syncAnswer(rows.map((r) => ({ id: r.id as string }))));
      }),
    delta:
      options.delta ??
      ((event, since) => {
        calls.delta.push({ event, since });
        return Promise.resolve(deltaAnswer("2026-12-02T12:02:00Z"));
      }),
    packText: (event) => Promise.resolve(options.packTexts?.[event] ?? null),
    savePack: (event, text) => {
      calls.saved.push({ event, text });
      return Promise.resolve();
    },
    // The fake's mark mirrors the real store's: a marked row leaves the pending queue.
    markSynced: (ids) => {
      calls.marks.push({ ids, at: Date.now() });
      queue = queue.filter((candidate) => !ids.includes(candidate.id));
      return Promise.resolve();
    },
  };
  return { calls, ports };
}

describe("groupUnsyncedByEvent (one door call per event)", () => {
  it("groups two events into two groups, the current event first", () => {
    const groups = groupUnsyncedByEvent(
      [row("a", { eventId: EV2 }), row("b"), row("c", { eventId: EV2 })],
      EV1,
    );
    expect(groups.map((group) => group.event)).toEqual([EV1, EV2]);
    expect(groups[0]?.rows.map((r) => r.id)).toEqual(["b"]);
    expect(groups[1]?.rows.map((r) => r.id)).toEqual(["a", "c"]);
  });

  it("rides rows without an event on the current event's group (the red reads' only honest home)", () => {
    const red = row("r", { outcome: "invalid", ticketId: null, eventId: null, entries: 0, allowance: null });
    const groups = groupUnsyncedByEvent([red], EV1);
    expect(groups).toEqual([{ event: EV1, rows: [red] }]);
  });

  it("holds eventless rows back when there is no current event — pending, never discarded", () => {
    expect(groupUnsyncedByEvent([row("r", { eventId: null })], null)).toEqual([]);
  });

  it("keeps the current event as a group even when it has no rows (the ~15 s free stamp)", () => {
    const groups = groupUnsyncedByEvent([row("a", { eventId: EV2 })], EV1);
    expect(groups.map((group) => group.event)).toEqual([EV1, EV2]);
    expect(groups[0]?.rows).toEqual([]);
  });
});

describe("toSyncRow (the door's batch row)", () => {
  it("carries the five required keys and omits every null field (the door's optional keys must be the right jsonb type)", () => {
    expect(toSyncRow(row("a"))).toEqual({
      id: "a",
      scannedAt: 1000,
      outcome: "admitted",
      entries: 1,
      notInPack: false,
      ticketId: T1,
      eventId: EV1,
      gate: "Puerta A",
      staff: "staff@hand.test",
    });
    expect(toSyncRow(row("r", { outcome: "forged", ticketId: null, eventId: null, entries: 0, allowance: null, gate: null, staff: null }))).toEqual({
      id: "r",
      scannedAt: 1000,
      outcome: "forged",
      entries: 0,
      notInPack: false,
    });
  });

  it("carries the manual word verbatim — the door's case list learned it in Part 1", () => {
    expect(toSyncRow(row("m", { outcome: "manual_admitted", entries: 2, allowance: 4 }))).toMatchObject({
      outcome: "manual_admitted",
      entries: 2,
    });
  });
});

describe("the routes' pure halves", () => {
  it("maps the door's words to status codes exactly the pack route's way", () => {
    expect(scanDoorStatus("28000")).toBe(401);
    expect(scanDoorStatus("42501")).toBe(403);
    expect(scanDoorStatus("22023")).toBe(500);
    expect(scanDoorStatus("P0002")).toBe(500);
    expect(scanDoorStatus("whatever")).toBe(500);
  });

  it("reads a good sync request and refuses a wounded one before the door is called", () => {
    const good = { event: EV1, device: DEVICE, gate: "Puerta A", scans: [{ id: "a", scannedAt: 1, outcome: "admitted", entries: 1, notInPack: false }] };
    expect(readSyncRequest(good)).toEqual({ event: EV1, device: DEVICE, gate: "Puerta A", scans: good.scans, pending: null });
    expect(readSyncRequest({ ...good, pending: 3 })).toEqual({ event: EV1, device: DEVICE, gate: "Puerta A", scans: good.scans, pending: 3 });
    expect(readSyncRequest({ ...good, pending: 0 })).toMatchObject({ pending: 0 });
    expect(readSyncRequest({ ...good, pending: null })).toMatchObject({ pending: null });
    expect(readSyncRequest({ ...good, event: "not-a-uuid" })).toBeNull();
    expect(readSyncRequest({ ...good, device: "nope" })).toBeNull();
    expect(readSyncRequest({ ...good, gate: 7 })).toBeNull();
    expect(readSyncRequest({ ...good, scans: "no array" })).toBeNull();
    expect(readSyncRequest({ ...good, scans: ["no object"] })).toBeNull();
    expect(readSyncRequest("not an object")).toBeNull();
    expect(readSyncRequest(null)).toBeNull();
  });

  it("refuses a wounded pending report (3.5): a negative, a float, a string — never a count", () => {
    const good = { event: EV1, device: DEVICE, gate: "Puerta A", scans: [] };
    expect(readSyncRequest({ ...good, pending: -1 })).toBeNull();
    expect(readSyncRequest({ ...good, pending: 1.5 })).toBeNull();
    expect(readSyncRequest({ ...good, pending: "3" })).toBeNull();
    // The route checks SHAPE only (3.5 decision 5's own words); the door's own 0..99999 bound
    // answers pending_invalid [22023], which reaches the app as an honest 500.
    expect(readSyncRequest({ ...good, pending: 100000 })).toMatchObject({ pending: 100000 });
    expect(readSyncRequest({ ...good, pending: 99999 })).toMatchObject({ pending: 99999 });
  });

  it("reads the delta cursor: absent is null (the full delta), a clock is normalized, garbage is refused", () => {
    expect(parseSince(null)).toEqual({ ok: true, since: null });
    expect(parseSince("")).toEqual({ ok: true, since: null });
    expect(parseSince("2026-12-02T12:00:00+00:00")).toEqual({ ok: true, since: "2026-12-02T12:00:00.000Z" });
    expect(parseSince("next Friday")).toEqual({ ok: false });
  });
});

describe("the doors' answers, read skeptically", () => {
  it("reads sync_scans' answer; a wounded body reads as a failed sync, never half an answer", () => {
    expect(readSyncAnswer(syncAnswer([{ id: SCAN1, stored: true, over_limit: true }]))).toEqual({
      next: "2026-12-02T12:01:00Z",
      scans: [{ id: SCAN1, stored: true, overLimit: true }],
    });
    expect(readSyncAnswer("not json")).toBeNull();
    expect(readSyncAnswer(syncAnswer([{ id: SCAN1 }]).replace("12:01:00", "soon"))).toBeNull();
    expect(readSyncAnswer(JSON.stringify({ next: "2026-12-02T12:01:00Z" }))).toBeNull();
    expect(readSyncAnswer(syncAnswer([{ id: "nope" }]))).toBeNull();
    expect(readSyncAnswer(syncAnswer([{ id: SCAN1, stored: "yes" }]))).toBeNull();
  });

  it("reads a delta; every scan MUST carry its own id (the merge dedupes by exactly it)", () => {
    const good = deltaAnswer("2026-12-02T12:02:00Z", {
      tickets: [{ id: T2, order: ORDER, type: TYPE, holder: "Bo", entries: 2, used: 0, voided: false }],
      voided: [T1],
      scans: [{ id: SCAN1, ticket: T2, entries: 1, at: "2026-12-05T23:30:00Z", gate: "Puerta B", staff: "other@hand.test" }],
    });
    expect(readDeltaAnswer(good)).toEqual({
      next: "2026-12-02T12:02:00Z",
      tickets: [{ id: T2, order: ORDER, orderRef: null, type: TYPE, holder: "Bo", entries: 2, used: 0, voided: false }],
      voided: [T1],
      scans: [{ id: SCAN1, ticket: T2, entries: 1, at: "2026-12-05T23:30:00Z", gate: "Puerta B", staff: "other@hand.test" }],
    });
    expect(readDeltaAnswer("not json")).toBeNull();
    // A scan without its id: not the delta door's shape.
    expect(
      readDeltaAnswer(deltaAnswer("2026-12-02T12:02:00Z", { scans: [{ ticket: T2, entries: 1, at: "2026-12-05T23:30:00Z", gate: null, staff: null }] })),
    ).toBeNull();
    expect(
      readDeltaAnswer(deltaAnswer("2026-12-02T12:02:00Z", { tickets: [{ id: T2, order: ORDER, type: TYPE, holder: "", entries: 2, used: 0, voided: false }] })),
    ).toBeNull();
    expect(readDeltaAnswer(deltaAnswer("2026-12-02T12:02:00Z", { voided: ["nope"] }))).toBeNull();
  });
});

describe("mergePackDelta (DECISION 6)", () => {
  const pack = (): EventPack => readEventPack(packText("2026-12-02T12:00:00Z")) as EventPack;

  it("appends new tickets, sets voided flags and advances the clock; the version stays 1", () => {
    const delta: DeltaDoorAnswer = {
      next: "2026-12-02T12:02:00Z",
      tickets: [{ id: T2, order: ORDER, orderRef: null, type: TYPE, holder: "Bo", entries: 2, used: 0, voided: false }],
      voided: [T1],
      scans: [],
    };
    const merged = mergePackDelta(pack(), delta);
    expect(merged.version).toBe(1);
    expect(merged.createdAt).toBe("2026-12-02T12:02:00Z");
    expect(merged.tickets).toEqual([
      { id: T1, order: ORDER, orderRef: null, type: TYPE, holder: "Ana", entries: 1, used: 0, voided: true },
      { id: T2, order: ORDER, orderRef: null, type: TYPE, holder: "Bo", entries: 2, used: 0, voided: false },
    ]);
  });

  it("appends scans deduped by id: merging the same delta twice adds each scan once", () => {
    const delta: DeltaDoorAnswer = {
      next: "2026-12-02T12:02:00Z",
      tickets: [],
      voided: [],
      scans: [
        { id: SCAN1, ticket: T1, entries: 1, at: "2026-12-05T23:30:00Z", gate: "Puerta B", staff: null },
        { id: SCAN2, ticket: null, entries: 2, at: "2026-12-05T23:40:00Z", gate: null, staff: null },
      ],
    };
    const once = mergePackDelta(pack(), delta);
    expect(once.scans).toHaveLength(2);
    const twice = mergePackDelta(once, delta);
    expect(twice.scans).toHaveLength(2);
  });

  it("does not append a ticket the pack already holds, and the write/read round trip keeps the merged shape whole", () => {
    const delta: DeltaDoorAnswer = {
      next: "2026-12-02T12:02:00Z",
      tickets: [{ id: T1, order: ORDER, orderRef: null, type: TYPE, holder: "Ana", entries: 1, used: 0, voided: false }],
      voided: [],
      scans: [{ id: SCAN1, ticket: T1, entries: 1, at: "2026-12-05T23:30:00Z", gate: "Puerta A", staff: "staff@hand.test" }],
    };
    const merged = mergePackDelta(pack(), delta);
    expect(merged.tickets).toHaveLength(1);
    // The stored pack stays the door's WIRE format: the writer is readEventPack's inverse,
    // scan ids included (the next merge dedupes by exactly them).
    expect(readEventPack(writeEventPack(merged))).toEqual(merged);
  });
});

describe("resolveConflicts / mergeConflicts (DECISION 8)", () => {
  it("names the ticket: the pack's holder when it knows it, the short id when it does not", () => {
    const pack = readEventPack(packText("2026-12-02T12:00:00Z"));
    expect(resolveConflicts([T1, T2], pack)).toEqual([
      { ticketId: T1, holder: "Ana" },
      { ticketId: T2, holder: null },
    ]);
    expect(resolveConflicts([T1], null)).toEqual([{ ticketId: T1, holder: null }]);
  });

  it("accumulates for the visit — a quiet tick never clears what the door flagged", () => {
    const known = [{ ticketId: T1, holder: "Ana" }];
    expect(mergeConflicts(known, [])).toEqual(known);
    expect(mergeConflicts(known, [{ ticketId: T1, holder: "Ana" }, { ticketId: T2, holder: null }])).toEqual([
      { ticketId: T1, holder: "Ana" },
      { ticketId: T2, holder: null },
    ]);
  });
});

describe("durable upload preparation", () => {
  it("uploads rejected reads without an event ID", async () => {
    const rejected = row(R1, { eventId: null, ticketId: null, entries: 0, outcome: "forged" });
    const { calls, ports } = harness({ queue: [rejected], currentEvent: EV1 });
    ports.prepareUpload = async (ids) => {
      expect(ids).toEqual([R1]);
      return [{ ...rejected, uploadAttempted: true }];
    };
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 0, uploaded: 1, pending: 0 });
    expect(calls.upload[0]).toMatchObject({ event: EV1, rows: [toSyncRow(rejected)] });
  });

  it("transmits the latest prepared record", async () => {
    const original = row(R1);
    const updated = { ...original, gate: "Puerta B", uploadAttempted: true };
    const { calls, ports } = harness({ queue: [original], currentEvent: EV1 });
    ports.prepareUpload = async () => [updated];
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 0, pending: 0 });
    expect(calls.upload[0]?.rows).toEqual([toSyncRow(updated)]);
  });

  it("does not transmit if durable preparation fails", async () => {
    const { calls, ports } = harness({ queue: [row(R1)], currentEvent: EV1 });
    ports.prepareUpload = async () => { throw new Error("storage unavailable"); };
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, uploaded: 0, pending: 1 });
    expect(calls.upload).toHaveLength(0);
    expect(calls.marks).toHaveLength(0);
  });

  it("rejects records moved to another event", async () => {
    const { calls, ports } = harness({ queue: [row(R1)], currentEvent: EV1 });
    ports.prepareUpload = async () => [row(R1, { eventId: EV2 })];
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, uploaded: 0, pending: 1 });
    expect(calls.upload).toHaveLength(0);
  });

  it("rejects duplicate or substituted prepared identities", async () => {
    for (const prepared of [[row(R1), row(R1)], [row(R1), row(R3)]]) {
      const { calls, ports } = harness({ queue: [row(R1), row(R2)], currentEvent: EV1 });
      ports.prepareUpload = async () => prepared;
      expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, uploaded: 0, pending: 2 });
      expect(calls.upload).toHaveLength(0);
    }
  });
});

describe("runSyncCycle", () => {
  it("runs the whole cycle per event: upload, then the delta since the pack's createdAt, then the save, then the marks", async () => {
    const r1 = row(R1);
    const r2 = row(R2, { eventId: EV2, ticketId: T2 });
    const { calls, ports } = harness({
      queue: [r1, r2],
      currentEvent: EV1,
      packTexts: { [EV1]: packText("2026-12-02T12:00:00Z") },
    });
    const report = await runSyncCycle(ports);

    // Two events, two door calls — the current event first. Each call states this event's
    // queue length at upload time (3.5's report: the phone's own truth, the server's stamp).
    expect(calls.upload.map((call) => call.event)).toEqual([EV1, EV2]);
    expect(calls.upload.map((call) => call.pending)).toEqual([1, 1]);
    expect(calls.upload[0]?.rows).toEqual([toSyncRow(r1)]);
    expect(calls.upload[0]?.gate).toBe("Puerta A");
    // Only the event with a stored pack gets the delta; since IS the pack's createdAt.
    expect(calls.delta).toEqual([{ event: EV1, since: "2026-12-02T12:00:00Z" }]);
    // The merged pack is saved whole, its clock advanced to the delta's next.
    expect(calls.saved).toHaveLength(1);
    expect(readEventPack(calls.saved[0]?.text ?? "")?.createdAt).toBe("2026-12-02T12:02:00Z");
    // The marks follow the save, one call per event.
    expect(calls.marks.map((mark) => mark.ids)).toEqual([[R1], [R2]]);
    expect(report).toMatchObject({
      events: [EV1, EV2],
      uploaded: 2,
      merged: [EV1],
      conflicts: [],
      failed: 0,
      lastSync: "2026-12-02T12:02:00Z",
      pending: 0,
    });
  });

  it("leaves the queue and the pack untouched when the upload fails — the next tick retries free", async () => {
    const { calls, ports } = harness({
      queue: [row(R1)],
      currentEvent: EV1,
      packTexts: { [EV1]: packText("2026-12-02T12:00:00Z") },
      upload: () => Promise.reject(new Error("offline")),
    });
    const report = await runSyncCycle(ports);
    expect(calls.delta).toEqual([]);
    expect(calls.saved).toEqual([]);
    expect(calls.marks).toEqual([]);
    expect(report).toMatchObject({ events: [], uploaded: 0, merged: [], failed: 1, lastSync: null, pending: 1 });
  });

  it("leaves the queue and the pack untouched when the delta fails, or its answer will not parse", async () => {
    for (const delta of [
      (): Promise<string> => Promise.reject(new Error("offline")),
      (): Promise<string> => Promise.resolve("not the door's answer"),
    ]) {
      const { calls, ports } = harness({
        queue: [row(R1)],
        currentEvent: EV1,
        packTexts: { [EV1]: packText("2026-12-02T12:00:00Z") },
        delta,
      });
      const report = await runSyncCycle(ports);
      expect(calls.saved).toEqual([]);
      expect(calls.marks).toEqual([]);
      expect(report).toMatchObject({ failed: 1, pending: 1, lastSync: null });
    }
  });

  it("treats a pack that will not parse as nothing to merge into — rows still mark, no pack write", async () => {
    const { calls, ports } = harness({
      queue: [row(R1)],
      currentEvent: EV1,
      packTexts: { [EV1]: "{corrupted" },
    });
    const report = await runSyncCycle(ports);
    expect(calls.delta).toEqual([]);
    expect(calls.saved).toEqual([]);
    expect(calls.marks.map((mark) => mark.ids)).toEqual([[R1]]);
    expect(report).toMatchObject({ events: [EV1], merged: [], failed: 0, pending: 0, lastSync: "2026-12-02T12:01:00Z" });
  });

  it("pages the door's own cap: 501 rows of one event ride two calls", async () => {
    const rows = Array.from({ length: SYNC_BATCH_MAX + 1 }, (_, index) => row(rowId(index)));
    const { calls, ports } = harness({ queue: rows, currentEvent: EV1 });
    await runSyncCycle(ports);
    expect(calls.upload).toHaveLength(2);
    expect(calls.upload[0]?.rows).toHaveLength(SYNC_BATCH_MAX);
    expect(calls.upload[1]?.rows).toHaveLength(1);
    // The pending report is the queue's length at upload time — the rows mark only after
    // every batch lands, so both calls state the same moment-in-time count.
    expect(calls.upload.map((call) => call.pending)).toEqual([SYNC_BATCH_MAX + 1, SYNC_BATCH_MAX + 1]);
  });

  it("stamps the device on the free ride: an empty current event still calls once, deltas and merges", async () => {
    const { calls, ports } = harness({
      queue: [],
      currentEvent: EV1,
      packTexts: { [EV1]: packText("2026-12-02T12:00:00Z") },
    });
    const report = await runSyncCycle(ports);
    // An empty queue reports 0 — the drained counter, never a silent column.
    expect(calls.upload).toEqual([{ event: EV1, gate: "Puerta A", rows: [], pending: 0 }]);
    expect(calls.saved).toHaveLength(1);
    expect(calls.marks).toEqual([]);
    expect(report).toMatchObject({ events: [EV1], uploaded: 0, merged: [EV1], pending: 0 });
  });

  it("collects the conflicts the door flagged, mapped to the phone's own tickets, deduped", async () => {
    const r1 = row(R1);
    const r2 = row(R2);
    const r3 = row(R3, { ticketId: null });
    const { ports } = harness({
      queue: [r1, r2, r3],
      currentEvent: EV1,
      upload: (_event, _gate, rows) =>
        Promise.resolve(
          syncAnswer(
            rows.map((candidate) => ({
              id: candidate.id as string,
              over_limit: candidate.id !== R3,
            })),
          ),
        ),
    });
    const report = await runSyncCycle(ports);
    expect(report.conflicts).toEqual([T1]);
  });

  it("uploads an event with rows but no pack without a delta, and still marks its rows", async () => {
    const r2 = row(R2, { eventId: EV2, ticketId: T2 });
    const { calls, ports } = harness({ queue: [r2], currentEvent: EV1 });
    const report = await runSyncCycle(ports);
    expect(calls.upload.map((call) => call.event)).toEqual([EV1, EV2]);
    expect(calls.delta).toEqual([]);
    expect(calls.saved).toEqual([]);
    expect(calls.marks.map((mark) => mark.ids)).toEqual([[R2]]);
    expect(report.merged).toEqual([]);
  });
});

describe("SCN-14 reversal-aware synchronization", () => {
  const START = "2026-12-02T12:00:00Z";
  const NEXT = "2026-12-02T12:02:00Z";
  const REV = "00000000-0000-0000-0000-0000000000d1";
  const REV2 = "00000000-0000-0000-0000-0000000000d2";
  const admission = { id: SCAN1, ticket: T1, entries: 1, at: START, gate: null, staff: null };
  const reversal = { id: REV, scanId: SCAN1, at: NEXT };
  const wireReversal = { id: REV, scan_id: SCAN1, at: NEXT };

  function v2Pack(): EventPack {
    const base = readEventPack(packText(START));
    if (base === null) throw new Error("Invalid test fixture");
    return { ...base, version: 2, scans: [admission], reversals: [] };
  }

  function delta(overrides: Partial<DeltaDoorAnswer> = {}): DeltaDoorAnswer {
    return { next: NEXT, tickets: [], voided: [], scans: [], packVersion: 2, reversals: [reversal], ...overrides };
  }

  function wire(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({ next: NEXT, tickets: [], voided: [], scans: [], pack_version: 2, reversals: [wireReversal], ...overrides });
  }

  it("reads a valid reversal delta", () => {
    expect(readDeltaAnswer(wire())).toEqual(delta());
  });

  it.each([undefined, null, {}, "invalid"])("rejects missing or malformed reversal arrays: %s", (reversals) => {
    expect(readDeltaAnswer(wire({ reversals }))).toBeNull();
  });

  it("rejects unsupported delta versions", () => {
    expect(readDeltaAnswer(wire({ pack_version: 3 }))).toBeNull();
  });

  it("rejects unversioned reversal payloads", () => {
    expect(readDeltaAnswer(wire({ pack_version: undefined }))).toBeNull();
  });

  it("rejects duplicate reversal ids", () => {
    expect(readDeltaAnswer(wire({ reversals: [wireReversal, wireReversal] }))).toBeNull();
  });

  it("rejects two reversals targeting the same admission", () => {
    expect(readDeltaAnswer(wire({ reversals: [wireReversal, { ...wireReversal, id: REV2 }] }))).toBeNull();
  });

  it("rejects duplicate admission ids in version 2 deltas", () => {
    expect(readDeltaAnswer(wire({ scans: [admission, admission] }))).toBeNull();
  });

  it("refreshes a staff email without duplicating the admission", () => {
    const pack = { ...v2Pack(), scans: [{ ...admission, staff: "old@example.test" }] };
    const updated = { ...admission, staff: "new@example.test" };
    const merged = mergePackDelta(pack, delta({ scans: [updated] }));
    expect(merged.scans).toEqual([updated]);
    expect(merged.reversals).toEqual([reversal]);
    expect(pack.scans[0]?.staff).toBe("old@example.test");
  });

  it("allows staff email removal from a previously synchronized admission", () => {
    const pack = { ...v2Pack(), scans: [{ ...admission, staff: "removed@example.test" }] };
    const merged = mergePackDelta(pack, delta({ scans: [admission] }));
    expect(merged.scans).toEqual([admission]);
    expect(readEventPack(writeEventPack(merged))).toEqual(merged);
  });

  it.each([
    { ticket: T2 },
    { entries: 2 },
    { at: NEXT },
    { gate: "Puerta B" },
  ])("rejects immutable admission changes even when staff metadata changes: %j", (change) => {
    expect(() => mergePackDelta(v2Pack(), delta({
      scans: [{ ...admission, ...change, staff: "new@example.test" }],
    }))).toThrow("conflicting admission record");
  });

  it("merges a reversal referencing an existing admission", () => {
    const merged = mergePackDelta(v2Pack(), delta());
    expect(merged.reversals).toEqual([reversal]);
    expect(merged.scans).toEqual([admission]);
    expect(readEventPack(writeEventPack(merged))).toEqual(merged);
  });

  it("merges a new admission and its reversal together", () => {
    const merged = mergePackDelta({ ...v2Pack(), scans: [] }, delta({ scans: [admission] }));
    expect(merged.scans).toEqual([admission]);
    expect(merged.reversals).toEqual([reversal]);
  });

  it("deduplicates identical admission and reversal replays", () => {
    const d = delta({ scans: [admission] });
    const once = mergePackDelta(v2Pack(), d);
    expect(mergePackDelta(once, d)).toEqual(once);
  });

  it("rejects a reversal referencing an unknown admission", () => {
    expect(() => mergePackDelta(v2Pack(), delta({ reversals: [{ ...reversal, scanId: SCAN2 }] }))).toThrow();
  });

  it("rejects a conflicting reversal replay", () => {
    const once = mergePackDelta(v2Pack(), delta());
    expect(() => mergePackDelta(once, delta({ reversals: [{ ...reversal, at: START }] }))).toThrow("conflicting reversal record");
  });

  it("rejects a second reversal of an already reversed admission", () => {
    const once = mergePackDelta(v2Pack(), delta());
    expect(() => mergePackDelta(once, delta({ reversals: [{ ...reversal, id: REV2 }] }))).toThrow();
  });

  it("rejects an attempt to change an original admission", () => {
    expect(() => mergePackDelta(v2Pack(), delta({ scans: [{ ...admission, entries: 2 }] }))).toThrow("conflicting admission record");
  });

  it("requires a full refresh for legacy packs receiving version 2 deltas", () => {
    const legacy = readEventPack(packText(START));
    if (legacy === null) throw new Error("Invalid legacy fixture");
    expect(() => mergePackDelta(legacy, delta())).toThrow("event pack refresh required");
  });

  it("refuses to downgrade a version 2 pack", () => {
    expect(() => mergePackDelta(v2Pack(), delta({ packVersion: 1, reversals: undefined }))).toThrow();
  });

  it("refuses a stale version 2 cursor", () => {
    expect(() => mergePackDelta(v2Pack(), delta({ next: "2026-12-02T11:59:00Z" }))).toThrow("stale delta cursor");
  });

  it("preserves prior reversals when a later delta has none", () => {
    const once = mergePackDelta(v2Pack(), delta());
    expect(mergePackDelta(once, delta({ reversals: [] })).reversals).toEqual([reversal]);
  });

  it.each([
    { statuses: [] },
    { statuses: [{ id: R2 }] },
    { statuses: [{ id: R1 }, { id: R1 }] },
  ])("preserves pending rows on incomplete or unexpected acknowledgements: $statuses", async ({ statuses }) => {
    const { calls, ports } = harness({ queue: [row(R1)], currentEvent: EV1, upload: () => Promise.resolve(syncAnswer(statuses)) });
    const report = await runSyncCycle(ports);
    expect(report).toMatchObject({ failed: 1, pending: 1, uploaded: 0 });
    expect(calls.marks).toEqual([]);
    expect(calls.saved).toEqual([]);
  });

  it("saves the confirmed reversal before marking the original row synced", async () => {
    const { calls, ports } = harness({ queue: [row(SCAN1)], currentEvent: EV1, packTexts: { [EV1]: writeEventPack(v2Pack()) }, delta: () => Promise.resolve(wire()) });
    const mark = ports.markSynced;
    ports.markSynced = async (ids, at) => {
      expect(readEventPack(calls.saved[0]?.text ?? "")?.reversals).toEqual([reversal]);
      await mark(ids, at);
    };
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 0, pending: 0, merged: [EV1] });
    expect(calls.marks).toHaveLength(1);
  });

  it("uploads an offline reversal and waits for its matching ledger identity", async () => {
    const original = row(SCAN1, { localUndo: { id: REV, at: 2000, staff: "staff@hand.test" } });
    const { calls, ports } = harness({ queue: [original], currentEvent: EV1, packTexts: { [EV1]: writeEventPack(v2Pack()) }, delta: () => Promise.resolve(wire()) });
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 0, pending: 0 });
    expect(calls.upload[0]?.rows[0]).toMatchObject({ entries: 1, localUndo: { id: REV, at: 2000 } });
    expect(calls.marks).toHaveLength(1);
  });

  it.each([{ reversals: [] }, { reversals: [{ id: REV2, scan_id: SCAN1, at: NEXT }] }])("preserves a pending local reversal when confirmation differs: %j", async ({ reversals }) => {
    const original = row(SCAN1, { localUndo: { id: REV, at: 2000, staff: "staff@hand.test" } });
    const { calls, ports } = harness({ queue: [original], currentEvent: EV1, packTexts: { [EV1]: writeEventPack(v2Pack()) }, delta: () => Promise.resolve(wire({ reversals })) });
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.marks).toHaveLength(0);
    expect(calls.saved).toHaveLength(0);
  });

  it("does not clear a reversed admission without an authoritative pack", async () => {
    const original = row(SCAN1, { localUndo: { id: REV, at: 2000, staff: "staff@hand.test" } });
    const { calls, ports } = harness({ queue: [original], currentEvent: EV1 });
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.marks).toHaveLength(0);
  });

  it("rejects a local reversal attributed to a different staff member", () => {
    expect(() => toSyncRow(row(SCAN1, { localUndo: { id: REV, at: 2000, staff: "other@hand.test" } }))).toThrow();
  });

  it("preserves pending admissions missing from the confirmed version 2 ledger", async () => {
    const { calls, ports } = harness({
      queue: [row(R1)],
      currentEvent: EV1,
      packTexts: { [EV1]: writeEventPack(v2Pack()) },
      delta: () => Promise.resolve(wire({ reversals: [] })),
    });
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.saved).toEqual([]);
    expect(calls.marks).toEqual([]);
  });

  it("preserves pending rows when saving a reversal fails", async () => {
    const { calls, ports } = harness({ queue: [row(SCAN1)], currentEvent: EV1, packTexts: { [EV1]: writeEventPack(v2Pack()) }, delta: () => Promise.resolve(wire()) });
    ports.savePack = () => Promise.reject(new Error("storage failure"));
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.marks).toEqual([]);
  });

  it("automatically upgrades a legacy pack before clearing pending admissions", async () => {
    const { calls, ports } = harness({
      queue: [row(SCAN1)],
      currentEvent: EV1,
      packTexts: { [EV1]: packText(START) },
      delta: () => Promise.resolve(wire()),
    });
    const replacement = { ...v2Pack(), createdAt: NEXT, reversals: [reversal] };
    const requested: string[] = [];
    ports.refreshPack = async (event) => {
      requested.push(event);
      return writeEventPack(replacement);
    };
    const report = await runSyncCycle(ports);
    expect(requested).toEqual([EV1]);
    expect(report).toMatchObject({ failed: 0, pending: 0, merged: [EV1] });
    expect(readEventPack(calls.saved[0]?.text ?? "")).toEqual(replacement);
    expect(calls.marks.map((mark) => mark.ids)).toEqual([[SCAN1]]);
  });

  it.each(["invalid", "legacy", "wrong_event", "stale", "missing_admission", "network_failure"])("preserves the legacy pack when refresh fails: %s", async (failure) => {
    const { calls, ports } = harness({
      queue: [row(SCAN1)],
      currentEvent: EV1,
      packTexts: { [EV1]: packText(START) },
      delta: () => Promise.resolve(wire()),
    });
    ports.refreshPack = async () => {
      const replacement = { ...v2Pack(), createdAt: NEXT };
      switch (failure) {
        case "invalid": return "not json";
        case "legacy": return packText(NEXT);
        case "wrong_event": return writeEventPack({ ...replacement, event: { ...replacement.event, id: EV2 } });
        case "stale": return writeEventPack({ ...replacement, createdAt: START });
        case "missing_admission": return writeEventPack({ ...replacement, scans: [] });
        default: throw new Error("network failure");
      }
    };
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.saved).toEqual([]);
    expect(calls.marks).toEqual([]);
  });

  it("does not download a replacement when both pack and delta already use version 2", async () => {
    const { ports } = harness({
      currentEvent: EV1,
      packTexts: { [EV1]: writeEventPack(v2Pack()) },
      delta: () => Promise.resolve(wire()),
    });
    let downloads = 0;
    ports.refreshPack = async () => {
      downloads += 1;
      throw new Error("unexpected refresh");
    };
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 0, merged: [EV1] });
    expect(downloads).toBe(0);
  });

  it("preserves the legacy pack and pending queue when refresh is required", async () => {
    const { calls, ports } = harness({ queue: [row(R1)], currentEvent: EV1, packTexts: { [EV1]: packText(START) }, delta: () => Promise.resolve(wire()) });
    expect(await runSyncCycle(ports)).toMatchObject({ failed: 1, pending: 1 });
    expect(calls.saved).toEqual([]);
    expect(calls.marks).toEqual([]);
  });
});

describe("readSyncAlerts (the ROUTE's half of the door's answer, 3.6 decision 6)", () => {
  const TICKET = "00000000-0000-0000-0000-000000a56002";

  it("reads the alerts newly opened by the call: the door's own three facts each", () => {
    const answer = JSON.stringify({
      next: "2026-12-04T12:01:00Z",
      scans: [],
      alerts: [{ ticket: TICKET, entries: 4, entries_admitted: 6 }],
    });
    expect(readSyncAlerts(JSON.parse(answer))).toEqual([
      { ticket: TICKET, entries: 4, entriesAdmitted: 6 },
    ]);
  });

  it("an ABSENT key is null (the pre-3.6 door answered nothing — there is nothing to mail), and an empty array is a quiet call", () => {
    expect(readSyncAlerts({ next: "2026-12-04T12:01:00Z", scans: [] })).toBeNull();
    expect(readSyncAlerts({})).toBeNull();
    const quiet = JSON.parse(
      JSON.stringify({ next: "2026-12-04T12:01:00Z", scans: [], alerts: [] }),
    );
    expect(readSyncAlerts(quiet)).toEqual([]);
  });

  it("a wounded half is null, all-or-nothing — it mails nothing, and that is the safe direction: the alert row itself is durable, the mail is the courtesy", () => {
    for (const wound of [
      { ticket: "not-a-uuid", entries: 4, entries_admitted: 6 },
      { ticket: TICKET, entries: 0, entries_admitted: 6 },
      { ticket: TICKET, entries: 4, entries_admitted: "6" },
      { ticket: TICKET },
    ]) {
      expect(readSyncAlerts({ alerts: [wound] })).toBeNull();
    }
    expect(readSyncAlerts({ alerts: "nope" })).toBeNull();
    expect(readSyncAlerts(null)).toBeNull();
  });
});
