/**
 * Otzar Sefarim Mobile - IndexedDB Persistent Key-Value Store
 * Replaces 5MB localStorage limit for library cache so thousands of books never trigger QuotaExceededError.
 * Reuses a single opened IDBDatabase connection across reads/writes.
 */

const DB_NAME = "otzar_sefarim_mobile_db";
const DB_VERSION = 1;
const STORE_NAME = "kv_store";

export interface IdbStorageOptions {
  /** Skip pinning large values (such as queued relay images) inside the in-RAM fallback map. */
  skipMemoryFallback?: boolean;
}

const memoryFallback = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase> | null = null;

function resetDbPromise(expected?: Promise<IDBDatabase>): void {
  if (!expected || dbPromise === expected) {
    dbPromise = null;
  }
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB unavailable"));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => resetDbPromise(promise);
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
        resetDbPromise(promise);
      };
      resolve(db);
    };
    req.onerror = () => {
      resetDbPromise(promise);
      reject(req.error || new Error("IndexedDB open failed"));
    };
    req.onblocked = () => {
      resetDbPromise(promise);
    };
  });
  dbPromise = promise;
  return promise;
}

export async function idbGet<T = unknown>(key: string, options?: IdbStorageOptions): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } catch {
    if (options?.skipMemoryFallback) return null;
    return (memoryFallback.get(key) as T) ?? null;
  }
}

export async function idbSet<T = unknown>(key: string, value: T, options?: IdbStorageOptions): Promise<void> {
  if (options?.skipMemoryFallback) {
    memoryFallback.delete(key);
  } else {
    memoryFallback.set(key, value);
  }
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("IndexedDB set failed"));
    });
  } catch (err) {
    if (options?.skipMemoryFallback) {
      throw err instanceof Error ? err : new Error("IndexedDB write failed");
    }
    // Non-fatal fallback when memory fallback is allowed
  }
}

export async function idbRemove(key: string, _options?: IdbStorageOptions): Promise<void> {
  memoryFallback.delete(key);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error("IndexedDB remove failed"));
    });
  } catch {
    // Non-fatal
  }
}
