// SCN-14: pure admission undo eligibility. No storage or network side effects.
// Only supervisors may undo the latest admission on the current event and device.
// Server authorization and transactional validation are required separately.

import { can, type Actor } from "@/lib/permissions";
import type { ScanRecord } from "@/lib/scan-decision";
import type { EventPack } from "@/lib/event-pack";

export const UNDO_WINDOW_MS = 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type UndoAnswer = {
  id: string;
  scanId: string;
  at: string;
  entriesRestored: number;
  replayed: boolean;
};

/** Never restore local entries from an unvalidated or unrelated response. */
export function readUndoAnswer(value: unknown, expectedScanId: string, expectedEntries: number): UndoAnswer | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const { id, scan_id, at, entries_restored, replayed } = row;
  if (typeof id !== "string" || !UUID.test(id)) return null;
  if (typeof scan_id !== "string" || !UUID.test(scan_id) || scan_id !== expectedScanId || id === scan_id) return null;
  if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) return null;
  if (typeof entries_restored !== "number" || !Number.isSafeInteger(entries_restored) || entries_restored < 1 || entries_restored !== expectedEntries) return null;
  if (typeof replayed !== "boolean") return null;
  return { id, scanId: scan_id, at, entriesRestored: entries_restored, replayed };
}

export type UndoFailure = "not_allowed" | "no_admission" | "already_undone" | "expired" | "invalid_time";

export type UndoDecision =
  | { ok: true; admission: ScanRecord; entries: number; expiresAt: number }
  | { ok: false; reason: UndoFailure };

/** Only known, never-transmitted admissions may be reversed offline. */
export function canUndoOffline(row: ScanRecord, staff: string | null, pack: EventPack): boolean {
  return staff !== null && row.staff === staff && row.uploadAttempted === false && row.syncedAt == null && row.localUndo === undefined && !row.notInPack && row.ticketId !== null && row.eventId === pack.event.id && pack.version === 2 && (row.outcome === "admitted" || row.outcome === "manual_admitted") && Number.isSafeInteger(row.entries) && row.entries > 0 && pack.tickets.some((ticket) => ticket.id === row.ticketId && !ticket.voided) && !pack.scans.some((scan) => scan.id === row.id) && !pack.reversals?.some((reversal) => reversal.scanId === row.id);
}

export type UndoContext = {
  actor: Actor;
  eventId: string;
  deviceId: string;
  now: number;
  undoneIds: ReadonlySet<string>;
};

export function decideUndo(rows: readonly ScanRecord[], context: UndoContext): UndoDecision {
  if (!can(context.actor, "undo_admission")) {
    return { ok: false, reason: "not_allowed" };
  }
  if (!Number.isSafeInteger(context.now) || context.now < 0) {
    return { ok: false, reason: "invalid_time" };
  }
  const admissions = rows.filter((row) =>
    row.eventId === context.eventId &&
    row.deviceId === context.deviceId &&
    row.ticketId !== null &&
    (row.outcome === "admitted" || row.outcome === "manual_admitted") &&
    Number.isSafeInteger(row.entries) && row.entries > 0
  );
  if (admissions.length === 0) return { ok: false, reason: "no_admission" };
  if (admissions.some((row) => !Number.isSafeInteger(row.scannedAt) || row.scannedAt < 0 || row.scannedAt > context.now)) {
    return { ok: false, reason: "invalid_time" };
  }
  // Simultaneous SCN-26 admissions share a real timestamp. Use ascending UUID
  // order as the deterministic tie-breaker, matching PostgreSQL's UUID ordering.
  const ordered = [...admissions].sort((a, b) => b.scannedAt - a.scannedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const [admission] = ordered;
  if (admission === undefined) {
    return { ok: false, reason: "no_admission" };
  }
  if (admission.localUndo !== undefined || context.undoneIds.has(admission.id)) {
    return { ok: false, reason: "already_undone" };
  }
  const expiresAt = admission.scannedAt + UNDO_WINDOW_MS;
  if (!Number.isSafeInteger(expiresAt)) return { ok: false, reason: "invalid_time" };
  if (context.now >= expiresAt) return { ok: false, reason: "expired" };
  return { ok: true, admission, entries: admission.entries, expiresAt };
}
