/**
 * Almacenes propios de Notebooks en IndexedDB (`bbs-notebooks`).
 *
 * Se mantienen en una base de datos separada de `bbs-cache` para no alterar el
 * esquema ni la versión de los almacenes del vault existentes. Si IndexedDB no
 * está disponible o falla, se usa un respaldo en memoria + localStorage.
 *
 *   notebooks         cuadernos { id, schemaVersion, title, description, folderId, blocks[], cover, createdAt, updatedAt }
 *   notebook_folders  carpetas { id, name, createdAt, updatedAt }
 */
const DB_NAME = "bbs-notebooks";
const DB_VERSION = 1;
const FALLBACK_KEY = "bbs-notebooks-fallback";

export const NB_STORES = ["notebooks", "notebook_folders"] as const;
export type NbStore = (typeof NB_STORES)[number];
export const NB_STORE_NOTEBOOKS: NbStore = "notebooks";
export const NB_STORE_FOLDERS: NbStore = "notebook_folders";

export interface NbWriteResult {
  ok: boolean;
  error?: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isNbStore(store: string): store is NbStore {
  return (NB_STORES as readonly string[]).includes(store);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(NB_STORE_NOTEBOOKS)) {
            db.createObjectStore(NB_STORE_NOTEBOOKS, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(NB_STORE_FOLDERS)) {
            db.createObjectStore(NB_STORE_FOLDERS, { keyPath: "id" });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              /* ignora */
            }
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

/* ---------- Respaldo en memoria + localStorage ---------- */

type FallbackData = Partial<Record<NbStore, Record<string, unknown>>>;
let fallbackCache: FallbackData | null = null;

function fallbackData(): FallbackData {
  if (fallbackCache) return fallbackCache;
  fallbackCache = {};
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") fallbackCache = parsed as FallbackData;
    }
  } catch {
    /* ignora */
  }
  return fallbackCache;
}

function persistFallback(): boolean {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(fallbackCache || {}));
    return true;
  } catch {
    return false;
  }
}

function fallbackBucket(store: NbStore): Record<string, unknown> {
  const data = fallbackData();
  if (!data[store]) data[store] = {};
  return data[store] as Record<string, unknown>;
}

function recordKey(value: unknown): string {
  const id = value && typeof value === "object" ? (value as { id?: unknown }).id : undefined;
  return typeof id === "string" ? id : "";
}

export async function nbGetAll<T>(store: NbStore): Promise<T[]> {
  const db = await openDb();
  if (!db) {
    return Object.values(fallbackBucket(store)) as T[];
  }
  if (!db.objectStoreNames.contains(store)) return [];
  return new Promise<T[]>((resolve) => {
    try {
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

export async function nbPutChecked<T>(store: NbStore, value: T | T[]): Promise<NbWriteResult> {
  const values = Array.isArray(value) ? value : [value];
  if (values.length === 0) return { ok: true };
  const db = await openDb();
  if (!db) {
    try {
      const bucket = fallbackBucket(store);
      for (const v of values) {
        const key = recordKey(v);
        if (!key) return { ok: false, error: "El registro no tiene identificador." };
        bucket[key] = v;
      }
      if (!persistFallback()) {
        return { ok: false, error: "No se pudo guardar en el almacenamiento local (cuota agotada o bloqueado)." };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "No se pudo guardar en el almacenamiento local." };
    }
  }
  if (!db.objectStoreNames.contains(store)) {
    return { ok: false, error: `El almacén ${store} no existe en la base de datos de Notebooks.` };
  }
  return new Promise<NbWriteResult>((resolve) => {
    try {
      const tx = db.transaction(store, "readwrite");
      const os = tx.objectStore(store);
      for (const v of values) os.put(v);
      tx.oncomplete = () => resolve({ ok: true });
      tx.onerror = () => resolve({ ok: false, error: tx.error?.message || "IndexedDB rechazó la escritura." });
      tx.onabort = () => resolve({ ok: false, error: tx.error?.message || "La escritura se canceló (cuota o bloqueo)." });
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : "No se pudo abrir la transacción de escritura." });
    }
  });
}

export async function nbDelete(store: NbStore, keys: string | string[]): Promise<boolean> {
  const list = Array.isArray(keys) ? keys : [keys];
  if (list.length === 0) return true;
  const db = await openDb();
  if (!db) {
    try {
      const bucket = fallbackBucket(store);
      for (const k of list) delete bucket[k];
      return persistFallback();
    } catch {
      return false;
    }
  }
  if (!db.objectStoreNames.contains(store)) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(store, "readwrite");
      const os = tx.objectStore(store);
      for (const k of list) os.delete(k);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export interface NbBatchOp {
  store: NbStore;
  put?: unknown[];
  remove?: string[];
}

/** Aplica altas y borrados de Notebooks en una única transacción atómica. */
export async function nbApplyBatch(ops: NbBatchOp[]): Promise<boolean> {
  const valid = ops.filter((op) => isNbStore(op.store));
  if (valid.length === 0) return true;
  const db = await openDb();
  if (!db) {
    try {
      for (const op of valid) {
        const bucket = fallbackBucket(op.store);
        for (const v of op.put || []) {
          const key = recordKey(v);
          if (key) bucket[key] = v;
        }
        for (const k of op.remove || []) delete bucket[k];
      }
      return persistFallback();
    } catch {
      return false;
    }
  }
  const stores = [...new Set(valid.map((op) => op.store))];
  for (const store of stores) {
    if (!db.objectStoreNames.contains(store)) return false;
  }
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(stores, "readwrite");
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      for (const op of valid) {
        const os = tx.objectStore(op.store);
        for (const v of op.put || []) os.put(v);
        for (const k of op.remove || []) os.delete(k);
      }
    } catch {
      resolve(false);
    }
  });
}
