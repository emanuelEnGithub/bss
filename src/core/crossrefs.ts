/**
 * Referencias cruzadas por capítulo.
 * Datos generados por utils/build-crossrefs.py:
 *   public/data/crossrefs/{bookFile}_{chapter}.json
 *     { "<verseNumber>": [ { bookFile, chapter, verse, label } ] }
 * Caché en memoria + IndexedDB.
 */
import { idbGet, idbSet } from "./cache/idb.ts";

export interface Crossref {
  bookFile: string;
  chapter: number;
  verse: number;
  label: string;
}

export type ChapterCrossrefs = Record<string, Crossref[]>;

const BASE = "/data/crossrefs";
const memory = new Map<string, ChapterCrossrefs>();
const inflight = new Map<string, Promise<ChapterCrossrefs>>();

/** Vacía la caché en memoria de referencias cruzadas. */
export function clearCrossrefsCache(): void {
  memory.clear();
}

export async function loadCrossrefs(bookFile: string, chapter: number): Promise<ChapterCrossrefs> {
  const key = `${bookFile}_${chapter}`;
  const cached = memory.get(key);
  if (cached) return cached;
  const pending = inflight.get(key);
  if (pending) return pending;

  const promise = (async (): Promise<ChapterCrossrefs> => {
    const idbKey = `xref:${key}`;
    const stored = await idbGet<ChapterCrossrefs>(idbKey);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      memory.set(key, stored);
      return stored;
    }
    const res = await fetch(`${BASE}/${key}.json`);
    if (res.status === 404) {
      const empty: ChapterCrossrefs = {};
      memory.set(key, empty);
      return empty;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as ChapterCrossrefs;
    const map = data && typeof data === "object" && !Array.isArray(data) ? data : {};
    memory.set(key, map);
    void idbSet(idbKey, map);
    return map;
  })().finally(() => inflight.delete(key));

  inflight.set(key, promise);
  return promise;
}
