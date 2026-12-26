/**
 * Caché persistente mínima sobre IndexedDB (sin dependencias).
 * Guarda valores JSON por clave. Si IndexedDB no está disponible o falla,
 * las operaciones se resuelven sin error (la app sigue usando memoria/red).
 */

const DB_NAME = "bbs-cache";
const STORE = "kv";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function runRequest<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest
): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) {
          resolve(undefined);
          return;
        }
        try {
          const tx = db.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      })
  );
}

/** Lee un valor JSON por clave. Devuelve undefined si no existe o hay error. */
export async function idbGet<T>(key: string): Promise<T | undefined> {
  const raw = await runRequest<string>("readonly", (store) => store.get(key));
  if (typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/** Guarda un valor JSON por clave. No lanza error si IndexedDB falla. */
export async function idbSet<T>(key: string, value: T): Promise<void> {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return;
  }
  await runRequest("readwrite", (store) => store.put(raw, key));
}

/** Elimina una clave. No lanza error si IndexedDB falla. */
export async function idbDelete(key: string): Promise<void> {
  await runRequest("readwrite", (store) => store.delete(key));
}
