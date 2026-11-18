// Local scan log in IndexedDB (SCN-07). No dependency, ~70 lines.
// A scan is written (and the transaction completed) BEFORE the result is shown.

import type { ScanRecord } from "@/lib/scan-decision";

const DB_NAME = "smartentry-scanner";
const DB_VERSION = 1;
const STORE = "scans";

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
