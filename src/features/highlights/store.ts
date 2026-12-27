/**
 * Persistencia propia de la feature de resaltados (IndexedDB `bss-highlights`).
 * Stores: highlights, actions, settings. Si IndexedDB falla, usa respaldo en localStorage.
 */

const DB_NAME = "bss-highlights";
const DB_VERSION = 1;
const STORES = ["highlights", "actions", "settings"] as const;
type StoreName = (typeof STORES)[number];
const FALLBACK_KEY = "bss-highlights-fallback";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const name of STORES) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {}
            dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

type FallbackData = Partial<Record<StoreName, Record<string, any>>>;
let fallbackCache: FallbackData | null = null;

function fallbackData(): FallbackData {
  if (fallbackCache) return fallbackCache;
  fallbackCache = {};
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") fallbackCache = parsed as FallbackData;
    }
  } catch {}
  return fallbackCache;
}

function persistFallback(): void {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(fallbackCache || {}));
  } catch {}
}

function fallbackBucket(store: StoreName): Record<string, any> {
  const data = fallbackData();
  if (!data[store]) data[store] = {};
  return data[store] as Record<string, any>;
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb();
  if (!db) return Object.values(fallbackBucket(store)) as T[];
  return new Promise<T[]>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(store)) {
        resolve([]);
        return;
      }
      const tx = db.transaction(store, "readonly");
      const req = tx.objectStore(store).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function put<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
  const db = await openDb();
  if (!db) {
    fallbackBucket(store)[value.id] = value;
    persistFallback();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(store)) {
        resolve();
        return;
      }
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function del(store: StoreName, id: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    delete fallbackBucket(store)[id];
    persistFallback();
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(store)) {
        resolve();
        return;
      }
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
