/**
 * Caché persistente mínima sobre IndexedDB (sin dependencias) y almacenes del vault.
 *
 * Base de datos `bbs-cache`:
 *   kv          caché clave → JSON (índice RV1909, capítulos, léxico, concordancia…)
 *   notes       notas del vault { id, title, bodyMd, ref?, tags[], plainText, createdAt, updatedAt }
 *   note_links  enlaces salientes { id, sourceId, targetType, targetKey }
 *   note_tags   etiquetas usadas { tag, count }
 *   highlights  resaltados por versículo { key, versionId, bookFile?, chapter?, segmentId, ranges[], updatedAt }
 *   word_notes  notas de palabra (marcador) { id, scope, versionId, bookFile, chapter, verse, start, end, text, body, createdAt, updatedAt }
 *   reading_plans       planes de lectura { id, name, description, startDate, durationDays, status, createdAt, updatedAt, templateId? }
 *   reading_plan_items  lecturas programadas { id, planId, date, order, bookFile, bookName, chapter, startVerse, endVerse, label, status, completedAt, completedManually, updatedAt }
 *   reading_sessions     sesiones del detector { id, startedAt, endedAt, updatedAt, heartbeatAt, open, interrupted, readingMs, studyMs, wordsExposed, versesExposed, chapters[], books[], wpmAvg, wpmSamples }
 *   reading_daily_stats  agregados diarios { date, readingMs, studyMs, sessions, wordsExposed, versesExposed, chapters[], books[], wpmSum, wpmSamples, updatedAt }
 *   chapter_marks        marcas de capítulo (leído / favorito) { key, versionId, bookFile, bookName?, chapter, readAt, favoritedAt, updatedAt }
 *   search_history       historial de búsquedas { id, query, mode, phraseMode, versionId, testament, bookFile, chapter, createdAt }
 *
 * Si IndexedDB no está disponible o falla, la caché `kv` se resuelve sin error
 * y los almacenes persistentes usan un respaldo en memoria + localStorage.
 */

const DB_NAME = "bbs-cache";
const STORE = "kv";
export const DB_VERSION = 6;

export const STORE_NOTES = "notes";
export const STORE_LINKS = "note_links";
export const STORE_TAGS = "note_tags";
export const STORE_HIGHLIGHTS = "highlights";
export const STORE_WORD_NOTES = "word_notes";
export const STORE_READING_PLANS = "reading_plans";
export const STORE_READING_PLAN_ITEMS = "reading_plan_items";
export const STORE_READING_SESSIONS = "reading_sessions";
export const STORE_READING_DAILY_STATS = "reading_daily_stats";
export const STORE_CHAPTER_MARKS = "chapter_marks";
export const STORE_SEARCH_HISTORY = "search_history";
const VAULT_STORES = [
  STORE_NOTES,
  STORE_LINKS,
  STORE_TAGS,
  STORE_HIGHLIGHTS,
  STORE_WORD_NOTES,
  STORE_READING_PLANS,
  STORE_READING_PLAN_ITEMS,
  STORE_READING_SESSIONS,
  STORE_READING_DAILY_STATS,
  STORE_CHAPTER_MARKS,
  STORE_SEARCH_HISTORY,
] as const;
type VaultStore = (typeof VAULT_STORES)[number];

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isVaultStore(store: string): store is VaultStore {
  return (VAULT_STORES as readonly string[]).includes(store);
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
          if (!db.objectStoreNames.contains(STORE_NOTES)) {
            db.createObjectStore(STORE_NOTES, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(STORE_LINKS)) {
            const links = db.createObjectStore(STORE_LINKS, { keyPath: "id" });
            links.createIndex("sourceId", "sourceId", { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_TAGS)) {
            db.createObjectStore(STORE_TAGS, { keyPath: "tag" });
          }
          if (!db.objectStoreNames.contains(STORE_HIGHLIGHTS)) {
            db.createObjectStore(STORE_HIGHLIGHTS, { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains(STORE_WORD_NOTES)) {
            db.createObjectStore(STORE_WORD_NOTES, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(STORE_READING_PLANS)) {
            db.createObjectStore(STORE_READING_PLANS, { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains(STORE_READING_PLAN_ITEMS)) {
            const planItems = db.createObjectStore(STORE_READING_PLAN_ITEMS, { keyPath: "id" });
            planItems.createIndex("byPlan", "planId", { unique: false });
            planItems.createIndex("byDate", "date", { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_READING_SESSIONS)) {
            const sessions = db.createObjectStore(STORE_READING_SESSIONS, { keyPath: "id" });
            sessions.createIndex("byStart", "startedAt", { unique: false });
          }
          if (!db.objectStoreNames.contains(STORE_READING_DAILY_STATS)) {
            db.createObjectStore(STORE_READING_DAILY_STATS, { keyPath: "date" });
          }
          if (!db.objectStoreNames.contains(STORE_CHAPTER_MARKS)) {
            db.createObjectStore(STORE_CHAPTER_MARKS, { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains(STORE_SEARCH_HISTORY)) {
            db.createObjectStore(STORE_SEARCH_HISTORY, { keyPath: "id" });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          // Si otra pestaña necesita actualizar el esquema, ceder la conexión.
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

/** Vacía el almacén de caché `kv` sin tocar las notas del vault. Devuelve true si funcionó. */
export async function idbClearKv(): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE)) {
        resolve(false);
        return;
      }
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/* ---------- Respaldo en memoria + localStorage si no hay IndexedDB ---------- */

const FALLBACK_KEY = "bbs-vault-fallback";
type FallbackData = Partial<Record<VaultStore, Record<string, any>>>;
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

function fallbackBucket(store: VaultStore): Record<string, any> {
  const data = fallbackData();
  if (!data[store]) data[store] = {};
  return data[store] as Record<string, any>;
}

function fallbackKey(store: VaultStore, value: any): string {
  if (store === STORE_NOTES) return String(value?.id ?? "");
  if (store === STORE_LINKS) return String(value?.id ?? "");
  if (store === STORE_HIGHLIGHTS) return String(value?.key ?? "");
  if (store === STORE_WORD_NOTES) return String(value?.id ?? "");
  if (store === STORE_READING_PLANS) return String(value?.id ?? "");
  if (store === STORE_READING_PLAN_ITEMS) return String(value?.id ?? "");
  if (store === STORE_READING_SESSIONS) return String(value?.id ?? "");
  if (store === STORE_READING_DAILY_STATS) return String(value?.date ?? "");
  if (store === STORE_CHAPTER_MARKS) return String(value?.key ?? "");
  if (store === STORE_SEARCH_HISTORY) return String(value?.id ?? "");
  return String(value?.tag ?? "");
}

/* ---------- Almacenes del vault (IndexedDB con respaldo) ---------- */

function runStoreRequest<T>(
  store: VaultStore,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest
): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve) => {
        if (!db) {
          resolve(undefined);
          return;
        }
        try {
          if (!db.objectStoreNames.contains(store)) {
            resolve(undefined);
            return;
          }
          const tx = db.transaction(store, mode);
          const req = fn(tx.objectStore(store));
          req.onsuccess = () => resolve(req.result as T);
          req.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      })
  );
}

/** Devuelve todos los registros de un almacén del vault. */
export async function storeGetAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  if (!db) {
    if (!isVaultStore(store)) return [];
    return Object.values(fallbackBucket(store)) as T[];
  }
  const result = await runStoreRequest<T[]>(store as VaultStore, "readonly", (s) => s.getAll());
  if (Array.isArray(result)) return result;
  if (!isVaultStore(store)) return [];
  return Object.values(fallbackBucket(store)) as T[];
}

async function putMany(store: VaultStore, values: any[]): Promise<void> {
  if (values.length === 0) return;
  const db = await openDb();
  if (!db) {
    const bucket = fallbackBucket(store);
    for (const v of values) bucket[fallbackKey(store, v)] = v;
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
      const os = tx.objectStore(store);
      for (const v of values) os.put(v);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Guarda uno o varios registros en un almacén del vault. */
export async function storePut<T>(store: string, value: T | T[]): Promise<void> {
  if (!isVaultStore(store)) return;
  const values = Array.isArray(value) ? value : [value];
  await putMany(store, values);
}

/** Elimina claves de un almacén del vault. */
export async function storeDelete(store: string, keys: string | string[]): Promise<void> {
  if (!isVaultStore(store)) return;
  const list = Array.isArray(keys) ? keys : [keys];
  if (list.length === 0) return;
  const db = await openDb();
  if (!db) {
    const bucket = fallbackBucket(store);
    for (const k of list) delete bucket[k];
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
      const os = tx.objectStore(store);
      for (const k of list) os.delete(k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface VaultStoreBatchOp {
  store: string;
  put?: unknown[];
  remove?: string[];
}

/**
 * Aplica altas y borrados sobre varios almacenes del vault en una única
 * transacción atómica. Devuelve true solo si la transacción se confirma;
 * si falla (cuota, error o aborto) no se aplica ningún cambio.
 */
export async function storeApplyBatch(ops: VaultStoreBatchOp[]): Promise<boolean> {
  const valid = ops.filter((op) => isVaultStore(op.store));
  const db = await openDb();
  if (!db) {
    try {
      for (const op of valid) {
        const store = op.store as VaultStore;
        const bucket = fallbackBucket(store);
        for (const v of op.put || []) bucket[fallbackKey(store, v)] = v;
        for (const k of op.remove || []) delete bucket[k];
      }
      persistFallback();
      return true;
    } catch {
      return false;
    }
  }
  const stores = [...new Set(valid.map((op) => op.store as VaultStore))];
  if (stores.length === 0) return true;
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
        const os = tx.objectStore(op.store as VaultStore);
        for (const v of op.put || []) os.put(v);
        for (const k of op.remove || []) os.delete(k);
      }
    } catch {
      resolve(false);
    }
  });
}
