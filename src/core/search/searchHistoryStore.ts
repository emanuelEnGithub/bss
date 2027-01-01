/**
 * Historial persistente de búsquedas en IndexedDB (almacén `search_history`,
 * respaldo localStorage/memoria mediante src/core/cache/idb.ts).
 * Migración aditiva: bbs-cache v6 añade el almacén sin tocar los anteriores.
 */
import {
  STORE_SEARCH_HISTORY,
  storeDelete,
  storeGetAll,
  storePut,
} from "../cache/idb.ts";
import { normalizeQuery } from "./text.ts";
import type { PhraseMode, SearchHistoryEntry, SearchMode, TestamentFilter } from "./types.ts";

export const SEARCH_HISTORY_LIMIT = 50;

let loaded = false;
let loadingPromise: Promise<void> | null = null;
let entries: SearchHistoryEntry[] = [];
let seq = 0;
const listeners = new Set<() => void>();

const MODES: SearchMode[] = ["exact", "related", "broad"];
const TESTAMENTS: TestamentFilter[] = ["all", "ot", "nt"];

function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

/** Valida y normaliza un registro de historial (tolerante a datos antiguos/corruptos). */
export function normalizeHistoryEntry(raw: unknown): SearchHistoryEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const query = typeof r.query === "string" ? r.query.trim() : "";
  if (!query || normalizeQuery(query).length === 0) return null;
  const mode = MODES.includes(r.mode as SearchMode) ? (r.mode as SearchMode) : "exact";
  const phraseMode: PhraseMode | null =
    r.phraseMode === "literal" || r.phraseMode === "fragmented" ? r.phraseMode : null;
  const versionId = typeof r.versionId === "string" && r.versionId.trim() ? r.versionId.trim() : "rv1909";
  const testament = TESTAMENTS.includes(r.testament as TestamentFilter)
    ? (r.testament as TestamentFilter)
    : "all";
  const bookFile = typeof r.bookFile === "string" && /^\d{2}$/.test(r.bookFile) ? r.bookFile : null;
  const chapterRaw = Number(r.chapter);
  const chapter = bookFile && Number.isInteger(chapterRaw) && chapterRaw > 0 ? chapterRaw : null;
  const createdAt = Number(r.createdAt);
  const id =
    typeof r.id === "string" && r.id
      ? r.id
      : `h-${Number.isFinite(createdAt) ? createdAt : 0}-${seq++}`;
  return {
    id,
    query,
    mode,
    phraseMode,
    versionId,
    testament,
    bookFile,
    chapter,
    createdAt: Number.isFinite(createdAt) ? createdAt : 0,
  };
}

function sortEntries(list: SearchHistoryEntry[]): SearchHistoryEntry[] {
  return list.slice().sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

/** Carga el historial desde IndexedDB (una vez). */
export function ensureSearchHistoryLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadingPromise) {
    loadingPromise = storeGetAll<unknown>(STORE_SEARCH_HISTORY)
      .then((rows) => {
        const list = Array.isArray(rows) ? rows.map(normalizeHistoryEntry).filter((x): x is SearchHistoryEntry => !!x) : [];
        entries = sortEntries(list).slice(0, SEARCH_HISTORY_LIMIT);
        loaded = true;
        notify();
      })
      .catch(() => {
        entries = [];
        loaded = true;
      })
      .finally(() => {
        loadingPromise = null;
      });
  }
  return loadingPromise;
}

export function isSearchHistoryLoaded(): boolean {
  return loaded;
}

export async function reloadSearchHistory(): Promise<SearchHistoryEntry[]> {
  loaded = false;
  await ensureSearchHistoryLoaded();
  return listSearchHistory();
}

export function listSearchHistory(): SearchHistoryEntry[] {
  return entries.slice();
}

function sameSearch(a: Pick<SearchHistoryEntry, "query" | "mode" | "phraseMode" | "versionId" | "testament" | "bookFile" | "chapter">, b: SearchHistoryEntry): boolean {
  return (
    normalizeQuery(a.query) === normalizeQuery(b.query) &&
    a.mode === b.mode &&
    (a.phraseMode ?? null) === (b.phraseMode ?? null) &&
    a.versionId === b.versionId &&
    a.testament === b.testament &&
    (a.bookFile ?? null) === (b.bookFile ?? null) &&
    (a.chapter ?? null) === (b.chapter ?? null)
  );
}

export type SearchHistoryInput = Omit<SearchHistoryEntry, "id" | "createdAt"> & { createdAt?: number };

/**
 * Añade una búsqueda al historial. Evita duplicados de la misma consulta y
 * parámetros: si ya existe, la mueve al principio con la fecha nueva.
 */
export async function addSearchHistory(input: SearchHistoryInput): Promise<SearchHistoryEntry | null> {
  await ensureSearchHistoryLoaded();
  const createdAt = input.createdAt ?? Date.now();
  const candidate = normalizeHistoryEntry({ ...input, id: `h-${createdAt}-${seq++}`, createdAt });
  if (!candidate) return null;
  // Elimina registros equivalentes (duplicado consecutivo o repetido).
  const existing = entries.find((e) => sameSearch(candidate, e));
  const next = entries.filter((e) => e !== existing);
  // Si ya existía, se conserva la consulta original escrita por el usuario.
  const saved: SearchHistoryEntry = existing ? { ...existing, createdAt } : candidate;
  next.unshift(saved);
  next.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const trimmed = next.slice(0, SEARCH_HISTORY_LIMIT);
  const removed = next.slice(SEARCH_HISTORY_LIMIT);
  entries = trimmed;
  await storePut(STORE_SEARCH_HISTORY, saved);
  for (const gone of removed) await storeDelete(STORE_SEARCH_HISTORY, gone.id);
  notify();
  return saved;
}

/** Elimina un registro individual del historial. */
export async function deleteSearchHistory(id: string): Promise<void> {
  await ensureSearchHistoryLoaded();
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return;
  entries = next;
  await storeDelete(STORE_SEARCH_HISTORY, id);
  notify();
}

/** Limpia todo el historial. */
export async function clearSearchHistory(): Promise<void> {
  await ensureSearchHistoryLoaded();
  const ids = entries.map((e) => e.id);
  entries = [];
  if (ids.length > 0) await storeDelete(STORE_SEARCH_HISTORY, ids);
  notify();
}

export function onSearchHistoryChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Solo para pruebas: restablece el estado en memoria sin tocar el almacenamiento. */
export function resetSearchHistoryMemory(): void {
  loaded = false;
  loadingPromise = null;
  entries = [];
  seq = 0;
}
