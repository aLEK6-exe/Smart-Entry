import { describe, expect, it } from "vitest";
import { decideUndo, readUndoAnswer, UNDO_WINDOW_MS, type UndoContext } from "./scan-undo";

describe("SCN-14 server-confirmed undo response", () => {
  const scanId = "00000000-0000-0000-0000-000000000001";
  const reversalId = "00000000-0000-0000-0000-000000000002";
  const at = "2026-12-05T12:00:00Z";
  const valid = { id: reversalId, scan_id: scanId, at, entries_restored: 3, replayed: false };

  it("accepts a confirmed group-pass reversal", () => {
    expect(readUndoAnswer(valid, scanId, 3)).toEqual({
      id: reversalId, scanId, at, entriesRestored: 3, replayed: false,
    });
  });

  it("accepts an idempotent retry", () => {
    expect(readUndoAnswer({ ...valid, replayed: true }, scanId, 3)?.replayed).toBe(true);
  });

  it.each([null, undefined, [], "invalid", 42, {}])("rejects malformed responses: %j", (value) => {
    expect(readUndoAnswer(value, scanId, 3)).toBeNull();
  });

  it.each([
    { id: null },
    { id: "invalid" },
    { id: scanId },
    { scan_id: reversalId },
    { scan_id: null },
    { at: "invalid" },
    { at: null },
    { entries_restored: 0 },
    { entries_restored: -1 },
    { entries_restored: 1.5 },
    { entries_restored: 4 },
    { entries_restored: "3" },
    { entries_restored: Number.MAX_SAFE_INTEGER + 1 },
    { replayed: null },
    { replayed: "false" },
  ])("rejects an invalid reversal field: %j", (change) => {
    expect(readUndoAnswer({ ...valid, ...change }, scanId, 3)).toBeNull();
  });

  it("rejects a response for a different admission", () => {
    expect(readUndoAnswer(valid, reversalId, 3)).toBeNull();
  });

  it("rejects a restored count different from the original admission", () => {
    expect(readUndoAnswer(valid, scanId, 2)).toBeNull();
  });
});
import type { ScanRecord } from "./scan-decision";

const NOW = 100_000;
const context: UndoContext = {
  actor: { role: "owner" },
  eventId: "event-a",
  deviceId: "device-a",
  now: NOW,
  undoneIds: new Set<string>(),
};

function admission(overrides: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id: "scan-a",
    scannedAt: NOW - 1000,
    outcome: "admitted",
    ticketId: "ticket-a",
    eventId: "event-a",
    entries: 1,
    allowance: 5,
    notInPack: false,
    gate: "Gate A",
    staff: "owner@example.test",
    deviceId: "device-a",
    syncedAt: null,
    ...overrides,
  };
}

describe("SCN-14 admission undo eligibility", () => {
  it("uses a sixty-second window", () => {
    expect(UNDO_WINDOW_MS).toBe(60_000);
  });

  it("allows an owner to undo a recent admission", () => {
    const row = admission();
    expect(decideUndo([row], context)).toEqual({ ok: true, admission: row, entries: 1, expiresAt: row.scannedAt + UNDO_WINDOW_MS });
  });

  it("allows a manager", () => {
    expect(decideUndo([admission()], { ...context, actor: { role: "manager" } }).ok).toBe(true);
  });

  it.each(["door_staff", "payment_reviewer", "rrpp"] as const)("denies %s", (role) => {
    expect(decideUndo([admission()], { ...context, actor: { role } })).toEqual({ ok: false, reason: "not_allowed" });
  });

  it("denies a platform administrator without a supervisor role", () => {
    expect(decideUndo([admission()], { ...context, actor: { platformAdmin: true } })).toEqual({ ok: false, reason: "not_allowed" });
  });

  it("denies an actor without a role", () => {
    expect(decideUndo([admission()], { ...context, actor: {} })).toEqual({ ok: false, reason: "not_allowed" });
  });

  it("restores the full group-pass admission count", () => {
    expect(decideUndo([admission({ entries: 4 })], context)).toMatchObject({ ok: true, entries: 4 });
  });

  it("supports manual admissions", () => {
    expect(decideUndo([admission({ outcome: "manual_admitted", entries: 2 })], context)).toMatchObject({ ok: true, entries: 2 });
  });

  it("does not exclude an already synchronized admission", () => {
    expect(decideUndo([admission({ syncedAt: NOW - 500 })], context).ok).toBe(true);
  });

  it("allows undo immediately before the deadline", () => {
    expect(decideUndo([admission({ scannedAt: NOW - UNDO_WINDOW_MS + 1 })], context).ok).toBe(true);
  });

  it.each([60_000, 60_001, 90_000])("rejects an admission aged %i milliseconds", (age) => {
    expect(decideUndo([admission({ scannedAt: NOW - age })], context)).toEqual({ ok: false, reason: "expired" });
  });

  it("allows an admission at the current instant", () => {
    expect(decideUndo([admission({ scannedAt: NOW })], context).ok).toBe(true);
  });

  it("rejects a future admission timestamp", () => {
    expect(decideUndo([admission({ scannedAt: NOW + 1 })], context)).toEqual({ ok: false, reason: "invalid_time" });
  });

  it.each([NaN, Infinity, -1, 1.5])("rejects an invalid current time %s", (now) => {
    expect(decideUndo([admission()], { ...context, now })).toEqual({ ok: false, reason: "invalid_time" });
  });

  it("selects the latest admission regardless of input order", () => {
    const older = admission({ id: "older", scannedAt: NOW - 5000 });
    const latest = admission({ id: "latest", scannedAt: NOW - 100 });
    for (const rows of [[older, latest], [latest, older]]) {
      expect(decideUndo(rows, context)).toMatchObject({ ok: true, admission: latest });
    }
  });

  it("ignores admissions belonging to another event or device", () => {
    const own = admission();
    const otherEvent = admission({ id: "other-event", eventId: "event-b", scannedAt: NOW });
    const otherDevice = admission({ id: "other-device", deviceId: "device-b", scannedAt: NOW });
    expect(decideUndo([otherEvent, own, otherDevice], context)).toMatchObject({ ok: true, admission: own });
  });

  it("ignores later rejected and cancelled scans", () => {
    const own = admission();
    const rejected = admission({ id: "red", outcome: "all_used", entries: 0, scannedAt: NOW });
    const cancelled = admission({ id: "cancel", outcome: "cancelled", entries: 0, scannedAt: NOW });
    expect(decideUndo([rejected, cancelled, own], context)).toMatchObject({ ok: true, admission: own });
  });

  it("prevents repeated undo without falling back to older admissions", () => {
    const older = admission({ id: "older", scannedAt: NOW - 5000 });
    const latest = admission({ id: "latest", scannedAt: NOW - 100 });
    expect(decideUndo([older, latest], { ...context, undoneIds: new Set([latest.id]) })).toEqual({ ok: false, reason: "already_undone" });
  });

  it("does not undo an already reversed local admission or fall back to older rows", () => {
    const latest = admission({ localUndo: { id: "reversal", at: NOW, staff: "owner@example.test" } });
    const older = admission({ id: "older", scannedAt: NOW - 2000 });
    expect(decideUndo([older, latest], context)).toEqual({ ok: false, reason: "already_undone" });
  });

  it("allows a new admission after an earlier admission was undone", () => {
    const older = admission({ id: "older", scannedAt: NOW - 5000 });
    const latest = admission({ id: "latest", scannedAt: NOW - 100 });
    expect(decideUndo([older, latest], { ...context, undoneIds: new Set([older.id]) })).toMatchObject({ ok: true, admission: latest });
  });

  it("selects the smallest UUID when batch admissions share a timestamp", () => {
    const first = admission({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const second = admission({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    for (const rows of [[first, second], [second, first]]) {
      expect(decideUndo(rows, context)).toMatchObject({ ok: true, admission: first });
    }
  });

  it("does not fall back to another simultaneous admission after undo", () => {
    const first = admission({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    const second = admission({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(decideUndo([second, first], { ...context, undoneIds: new Set([first.id]) })).toEqual({ ok: false, reason: "already_undone" });
  });

  it("prioritizes the latest timestamp over UUID ordering", () => {
    const older = admission({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", scannedAt: NOW - 2000 });
    const latest = admission({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", scannedAt: NOW - 1000 });
    expect(decideUndo([older, latest], context)).toMatchObject({ ok: true, admission: latest });
  });

  it("rejects an empty admission history", () => {
    expect(decideUndo([], context)).toEqual({ ok: false, reason: "no_admission" });
  });

  it("ignores rows without a ticket or valid positive integer count", () => {
    const rows = [admission({ ticketId: null }), admission({ entries: 0 }), admission({ entries: -1 }), admission({ entries: 1.5 }), admission({ entries: NaN })];
    expect(decideUndo(rows, context)).toEqual({ ok: false, reason: "no_admission" });
  });

  it("does not mutate the original admission record", () => {
    const row = Object.freeze(admission());
    const before = { ...row };
    expect(decideUndo([row], context).ok).toBe(true);
    expect(row).toEqual(before);
  });
});
