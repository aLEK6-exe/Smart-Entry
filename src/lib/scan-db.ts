// Local scan log in IndexedDB (SCN-07). No dependency, ~70 lines.
// A scan is written (and the transaction completed) BEFORE the result is shown.
//
// Version 2 (3.2 Part 2) adds the PACKS store: one event's downloaded pack, kept as raw TEXT
// (the door's jsonb exactly as it arrived) plus the device's own download time. The pack is
// never parsed on write and never repaired on read: the skeptical reader (event-pack.ts) is
// the only interpreter, so a corrupted pack reads as "no pack", never half a pack. Both
// stores are created behind contains() guards, so a v1 phone upgrades in place and keeps its
// unsynced scans.

import type { ScanRecord } from "@/lib/scan-decision";

const DB_NAME = "smartentry-scanner";
const DB_VERSION = 2;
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
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite", { durability: "strict" });
  tx.objectStore(STORE).add(record);
  await complete(tx);
}

/** Entries already admitted for this ticket, according to this device's log. */
export async function admittedEntries(ticketId: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readonly");
  const rows = (await result(tx.objectStore(STORE).index("ticketId").getAll(ticketId))) as ScanRecord[];
  return rows.reduce((sum, row) => sum + row.entries, 0);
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

export async function clearScans(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).clear();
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
