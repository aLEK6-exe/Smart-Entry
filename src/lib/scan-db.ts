// Local scan log in IndexedDB (SCN-07). No dependency, ~70 lines.
// A scan is written (and the transaction completed) BEFORE the result is shown.
//
// Version 2 (3.2 Part 2) adds the PACKS store: one event's downloaded pack, kept as raw TEXT
// (the door's jsonb exactly as it arrived) plus the device's own download time. The pack is
// never parsed on write and never repaired on read: the skeptical reader (event-pack.ts) is
// the only interpreter, so a corrupted pack reads as "no pack", never half a pack. Both
// stores are created behind contains() guards, so a v1 phone upgrades in place and keeps its
// unsynced scans.
//
// Version 3 (3.4 Part 2) adds the syncedAt index and the sync's two log operations:
// unsyncedScans() (the pending queue — every row the door has not confirmed) and
// markSynced(ids, at). Rows written before 3.4 carry no syncedAt field at all; undefined and
// null both read as pending, which is correct — the door has never confirmed them.

import type { ScanRecord } from "@/lib/scan-decision";
import { readEventPack } from "@/lib/event-pack";
import { canUndoOffline, decideUndo } from "@/lib/scan-undo";

const DB_NAME = "smartentry-scanner";
const DB_VERSION = 3;
const STORE = "scans";
const PACKS = "packs";

/** One event's pack as stored: raw text plus the device's own download time. */
export type StoredPack = {
  eventId: string;
  text: string;
  savedAt: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("ticketId", "ticketId");
        store.createIndex("scannedAt", "scannedAt");
        store.createIndex("syncedAt", "syncedAt");
      } else {
        // A v2 phone upgrading in place: the scans store already exists, the syncedAt index
        // does not. The version-change transaction is the only safe place to add it.
        const store = request.transaction?.objectStore(STORE);
        if (store !== undefined && !store.indexNames.contains("syncedAt")) {
          store.createIndex("syncedAt", "syncedAt");
        }
      }
      if (!db.objectStoreNames.contains(PACKS)) {
        db.createObjectStore(PACKS, { keyPath: "eventId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error("IndexedDB could not be opened"));
    };
  });
  return dbPromise;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export async function addScan(record: ScanRecord): Promise<void> {
  await addScans([record]);
}

/** SCN-26: individual admission records, persisted as one atomic batch. */
export async function addScans(records: readonly ScanRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" });
  const finished = complete(tx);
  const store = tx.objectStore(STORE);
  try {
    for (const record of records) store.add({ ...record, uploadAttempted: false });
  } catch (error) {
    tx.abort();
    await finished.catch(() => undefined);
    throw error;
  }
  await finished;
}

/** Entries already admitted for this ticket, according to this device's log. */
export async function admittedEntries(ticketId: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const rows = (await result(tx.objectStore(STORE).index("ticketId").getAll(ticketId))) as ScanRecord[];
  return rows.reduce((sum, row) => sum + (row.localUndo === undefined ? row.entries : 0), 0);
}

/** This device's whole log for one ticket — the decision's own-scans half (3.3): the sum is
 * the used count and the admitted rows are the red screens' "when, where, by whom". */
export async function scansForTicket(ticketId: string): Promise<ScanRecord[]> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  return (await result(tx.objectStore(STORE).index("ticketId").getAll(ticketId))) as ScanRecord[];
}

export async function countScans(): Promise<number> {
  const db = await openDb();
  return result(db.transaction(STORE, "readonly").objectStore(STORE).count());
}

export async function recentScans(limit: number): Promise<ScanRecord[]> {
  const db = await openDb();
  const request = db.transaction(STORE, "readonly").objectStore(STORE).index("scannedAt").openCursor(null, "prev");
  return new Promise<ScanRecord[]>((resolve, reject) => {
    const rows: ScanRecord[] = [];
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor !== null && rows.length < limit) {
        rows.push(cursor.value as ScanRecord);
        cursor.continue();
      } else {
        resolve(rows);
      }
    };
    request.onerror = () => reject(request.error ?? new Error("IndexedDB cursor failed"));
  });
}

// SCN-14: rejected scans must not hide an otherwise eligible admission.
// Include future timestamps so the eligibility decision can reject clock anomalies.
export async function scansSince(since: number): Promise<ScanRecord[]> {
  if (!Number.isSafeInteger(since) || since < 0) {
    throw new Error("Invalid scan history boundary");
  }
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  return (await result(tx.objectStore(STORE).index("scannedAt").getAll(IDBKeyRange.lowerBound(since)))) as ScanRecord[];
}

/** Atomically reverse a local admission before any upload attempt. The caller
 * must hold previously verified supervisor capability for this event. */
export async function undoLocalAdmission(input: { scanId: string; eventId: string; deviceId: string; staff: string }): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([STORE, PACKS], "readwrite", { durability: "strict" });
  const finished = complete(tx);
  const store = tx.objectStore(STORE);
  let failure: Error | null = null;
  const refuse = (error: unknown) => {
    failure = error instanceof Error ? error : new Error("Offline undo failed");
    try { tx.abort(); } catch { /* Already aborted. */ }
  };
  const packRequest = tx.objectStore(PACKS).get(input.eventId);
  packRequest.onsuccess = () => {
    try {
      const stored = packRequest.result as StoredPack | undefined;
      const pack = stored === undefined ? null : readEventPack(stored.text);
      if (pack === null || pack.version !== 2 || pack.event.id !== input.eventId) throw new Error("Refresh the event pack before undoing offline.");
      const rowsRequest = store.getAll();
      rowsRequest.onsuccess = () => {
        try {
          const now = Date.now();
          const decision = decideUndo(rowsRequest.result as ScanRecord[], {
            actor: { role: "manager" }, eventId: input.eventId, deviceId: input.deviceId, now,
            undoneIds: new Set(pack.reversals?.map((row) => row.scanId) ?? []),
          });
          if (!decision.ok || decision.admission.id !== input.scanId || !canUndoOffline(decision.admission, input.staff, pack)) throw new Error("Admission changed or may have been transmitted. Reconnect to undo.");
          store.put({ ...decision.admission, localUndo: { id: crypto.randomUUID(), at: now, staff: input.staff } });
        } catch (error) { refuse(error); }
      };
    } catch (error) { refuse(error); }
  };
  try { await finished; } catch (error) { throw failure ?? error; }
}

export async function clearScans(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
  await complete(tx);
}

// ---------------------------------------------------------------------------
// The sync's two log operations (3.4 Part 2).

/** The PENDING queue: every row the door has not confirmed (SCN-20's badge counts it).
 *  The syncedAt index cannot answer this set honestly — a row written before 3.4 carries no
 *  field at all and therefore sits OUTSIDE the index (undefined and null both mean pending) —
 *  so the honest read is the whole log, filtered. */
export async function prepareUpload(ids: readonly string[]): Promise<ScanRecord[]> {
  if (ids.length === 0) return [];
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate upload identities");
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" });
  const finished = complete(tx);
  void finished.catch(() => undefined);
  const store = tx.objectStore(STORE);
  try {
    const rows = await Promise.all(ids.map((id) => result(store.get(id)))) as (ScanRecord | undefined)[];
    const prepared: ScanRecord[] = [];
    for (const row of rows) {
      if (row === undefined || row.syncedAt != null) throw new Error("Upload queue changed; retry synchronization");
      const next = { ...row, uploadAttempted: true };
      store.put(next);
      prepared.push(next);
    }
    await finished;
    return prepared;
  } catch (error) {
    try { tx.abort(); } catch { /* Transaction already completed or aborted. */ }
    await finished.catch(() => undefined);
    throw error;
  }
}

export async function unsyncedScans(): Promise<ScanRecord[]> {
  const db = await openDb();
  const rows = await result(db.transaction(STORE, "readonly").objectStore(STORE).getAll());
  return (rows as ScanRecord[]).filter((row) => row.syncedAt == null);
}

/** Marks rows the door confirmed, all-or-nothing in ONE transaction. A row that no longer
 *  exists (a Clear ran between the read and the mark) is skipped — the log's truth wins.
 *  The put is issued inside each get's success handler, the one place the transaction is
 *  guaranteed still active; awaiting between requests would risk an auto-commit. */
export async function markSynced(ids: string[], at: number): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" });
  const store = tx.objectStore(STORE);
  for (const id of ids) {
    const getRequest = store.get(id);
    getRequest.onsuccess = () => {
      if (getRequest.result !== undefined) {
        store.put({ ...(getRequest.result as ScanRecord), syncedAt: at });
      }
    };
  }
  await complete(tx);
}

// ---------------------------------------------------------------------------
// The packs store (3.2 Part 2): event id → { text, savedAt }.

/** Saves one event's pack, replacing any earlier pack of the same event. Strict durability:
 * the write must survive an app kill before Prepare may report "pack saved". */
export async function savePack(eventId: string, text: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(PACKS, "readwrite", { durability: "strict" });
  const row: StoredPack = { eventId, text, savedAt: Date.now() };
  tx.objectStore(PACKS).put(row);
  await complete(tx);
}

/** The stored pack of one event, or null when none. The text comes back unread — parsing it
 * is readEventPack's job, so a corrupted pack surfaces as "no pack" at the reader, not here. */
export async function readPack(eventId: string): Promise<StoredPack | null> {
  const db = await openDb();
  const row = await result(db.transaction(PACKS, "readonly").objectStore(PACKS).get(eventId));
  return (row as StoredPack | undefined) ?? null;
}
