import type { Corpus, Document, Segment } from "./types";
import { idbGet, idbSet } from "./cache/idb.ts";

const RV1909_BASE = "/data/rv1909/spa";
const INDEX_CACHE_KEY = "rv1909:index";
const CHAPTER_CACHE_PREFIX = "rv1909:ch:";

/* Caché en memoria (capa rápida antes de IndexedDB) */
let indexMemory: RVBookIndexEntry[] | null = null;
let indexInflight: Promise<RVBookIndexEntry[]> | null = null;
const chapterMemory = new Map<string, Segment[]>();
const chapterInflight = new Map<string, Promise<Segment[]>>();

export interface RVBookIndexEntry {
  file: string;
  bookName: string;
  chapters: number[];
}

export interface Chapter {
  number: number;
  segments: Segment[];
}

export interface RVBook {
  file: string;
  bookName: string;
  chapters: Chapter[];
}

/**
 * Extrae el nombre del libro de una referencia tipo "Génesis 1:1" → "Génesis".
 */
export function bookNameFromScope(scope: string): string {
  return scope.replace(/\s+\d+:\d+$/, "").trim();
}

/**
 * Extrae el número de capítulo de una referencia tipo "Génesis 1:1" → 1.
 */
export function chapterFromScope(scope: string): number | null {
  const m = scope.match(/(\d+):(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Carga el índice de libros desde metadata.json.
 * Lee scripture_burrito.ingredients y devuelve un array ordenado por número de archivo.
 */
export async function loadRV1909Index(): Promise<RVBookIndexEntry[]> {
  if (indexMemory) return indexMemory;
  if (indexInflight) return indexInflight;
  indexInflight = (async (): Promise<RVBookIndexEntry[]> => {
    const stored = await idbGet<RVBookIndexEntry[]>(INDEX_CACHE_KEY);
    if (Array.isArray(stored) && stored.length > 0) {
      indexMemory = stored;
      return stored;
    }
    const entries = await fetchRV1909Index();
    indexMemory = entries;
    void idbSet(INDEX_CACHE_KEY, entries);
    return entries;
  })().finally(() => {
    indexInflight = null;
  });
  return indexInflight;
}

async function fetchRV1909Index(): Promise<RVBookIndexEntry[]> {
  const resp = await fetch(`${RV1909_BASE}/metadata.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando metadata.json`);
  const metadata = await resp.json();

  const ingredients = metadata.scripture_burrito?.ingredients;
  if (!ingredients || typeof ingredients !== "object") {
    throw new Error("metadata.json no contiene scripture_burrito.ingredients");
  }

  const bookMap = new Map<string, { bookName: string; chapters: Set<number> }>();

  for (const [file, info] of Object.entries(ingredients as Record<string, any>)) {
    // Solo archivos de contenido bíblico: json/XX.content.json
    if (!/^json\/\d+\.content\.json$/.test(file)) continue;

    const scopeObj = info.scope;
    if (!scopeObj || typeof scopeObj !== "object") continue;

    const scopeEntries = Object.values(scopeObj).flat() as string[];
    if (scopeEntries.length === 0) continue;

    const m = file.match(/^json\/(\d+)\.content\.json$/);
    const baseFile = m ? m[1] : file;
    const firstScope = scopeEntries[0];
    const bookName = bookNameFromScope(firstScope);

    let entry = bookMap.get(baseFile);
    if (!entry) {
      entry = { bookName, chapters: new Set() };
      bookMap.set(baseFile, entry);
    }

    for (const scope of scopeEntries) {
      const ch = chapterFromScope(scope);
      if (ch !== null) entry.chapters.add(ch);
    }
  }

  const entries: RVBookIndexEntry[] = Array.from(bookMap.entries()).map(
    ([file, data]) => ({
      file,
      bookName: data.bookName,
      chapters: Array.from(data.chapters).sort((a, b) => a - b),
    })
  );

  // Ordenar por número de archivo (01, 02, ... 66)
  entries.sort((a, b) => {
    const na = parseInt(a.file.match(/\d+/)?.[0] ?? "0", 10);
    const nb = parseInt(b.file.match(/\d+/)?.[0] ?? "0", 10);
    return na - nb;
  });

  return entries;
}

/**
 * Extrae capítulo y versículo de index_reference (formato BBCCCVVV).
 */
export function parseIndexReference(ref: string): { chapter: number; verse: number } {
  // Formato: 100 + libro(2) + capítulo(3) + versículo(3) → p. ej. 10001001001 = Génesis 1:1.
  const s = String(ref ?? "");
  const chapter = parseInt(s.slice(5, 8), 10) || 0;
  const verse = parseInt(s.slice(8, 11), 10) || 0;
  return { chapter, verse };
}

/**
 * Carga un libro específico y lo agrupa por capítulo usando los capítulos ya
 * procesados (`chapters/XX_Y.json`). Acepta "01" o "01.content.json".
 */
export async function loadRV1909Book(file: string): Promise<RVBook> {
  const index = await loadRV1909Index();
  const wanted = String(file ?? "").replace(/\.content\.json$/, "");
  const entry = index.find((b) => b.file === wanted || b.file === file);
  if (!entry) throw new Error(`Libro no encontrado: ${file}`);

  const chapters: Chapter[] = [];
  for (const chapter of entry.chapters) {
    const segments = await loadRV1909Chapter(entry.file, chapter);
    chapters.push({ number: chapter, segments });
  }
  return { file: entry.file, bookName: entry.bookName, chapters };
}

/**
 * Devuelve un Corpus vacío (los documentos se cargan bajo demanda).
 */
/**
 * Carga un capítulo individual desde chapters/XX_Y.json.
 * Devuelve el array de segmentos (versículos) del capítulo.
 */
export async function loadRV1909Chapter(bookFile: string, chapter: number): Promise<Segment[]> {
  const key = `${bookFile}_${chapter}`;
  const cached = chapterMemory.get(key);
  if (cached) return cached;
  const inflight = chapterInflight.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<Segment[]> => {
    const stored = await idbGet<Segment[]>(`${CHAPTER_CACHE_PREFIX}${key}`);
    if (Array.isArray(stored) && stored.length > 0) {
      chapterMemory.set(key, stored);
      return stored;
    }
    const resp = await fetch(`${RV1909_BASE}/chapters/${key}.json`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando capítulo ${key}`);
    const verses = await resp.json();
    if (!Array.isArray(verses)) throw new Error(`El contenido de ${key} no es un array`);
    const segments = verses as Segment[];
    chapterMemory.set(key, segments);
    void idbSet(`${CHAPTER_CACHE_PREFIX}${key}`, segments);
    return segments;
  })().finally(() => {
    chapterInflight.delete(key);
  });

  chapterInflight.set(key, promise);
  return promise;
}

export async function loadRV1909Corpus(): Promise<Corpus> {
  return {
    id: "rv1909",
    title: "Reina Valera 1909",
    language: "es",
    documents: [],
  };
}
