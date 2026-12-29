/**
 * Comentarios históricos por temporadas.
 *
 * Datos generados por utils/build-commentaries.py:
 *   public/data/commentaries/index.json                     temporadas, autores y cobertura
 *   public/data/commentaries/{era}/{book}/{chapter}.json    entradas del capítulo (HTML pre-renderizado)
 *
 * Cada comentario es { era, author, work, ref, from, to, html }; `html` ya viene
 * convertido desde Markdown/HTML en el build y saneado.
 * Solo se cargan los capítulos de las temporadas que tienen datos para el pasaje,
 * con caché en memoria e IndexedDB.
 */
import { idbGet, idbSet } from "./cache/idb.ts";

export type CommentaryEra =
  | "patristic"
  | "medieval"
  | "reformation"
  | "enlightenment"
  | "modern"
  | "contemporary";

export interface CommentaryEntry {
  era: CommentaryEra;
  author: string;
  work: string;
  ref: string;
  /** Primer versículo del capítulo al que aplica el comentario. */
  from: number;
  /** Último versículo del capítulo al que aplica el comentario. */
  to: number;
  /** HTML pre-renderizado del original. Ausente cuando el build ya trae `text_es`. */
  html?: string;
  /** Clave estable del bloque (hash del texto), usada para la caché de traducción. */
  key?: string;
  /** Texto original en inglés, cuando la fuente no es española. */
  text_en?: string;
  /** Traducción al español incluida en el build (fuente ES o caché del pipeline). */
  text_es?: string;
}

/** Metadatos de una temporada dentro de index.json. */
export interface CommentarySource {
  id: CommentaryEra;
  name: string;
  authors: string[];
  /** bookFile → capítulos con datos. */
  books: Record<string, number[]>;
  entries: number;
  pending?: boolean;
  message?: string;
}

export interface CommentarySourceInfo {
  id: string;
  name: string;
  url: string;
  license: string;
}

export interface CommentaryIndex {
  version: number;
  eras: CommentarySource[];
  books: Record<string, { name: string; chapters: number }>;
  sources?: CommentarySourceInfo[];
}

export interface CommentaryAuthorGroup {
  name: string;
  entries: CommentaryEntry[];
}

export interface CommentaryEraGroup {
  era: CommentaryEra;
  name: string;
  pending?: boolean;
  message?: string;
  authors: CommentaryAuthorGroup[];
}

interface ChapterFile {
  era?: string;
  book?: string;
  chapter?: number;
  entries?: CommentaryEntry[];
}

const BASE = "/data/commentaries";
const INDEX_URL = `${BASE}/index.json`;
const INDEX_CACHE_KEY = "comm:index";
const CHAPTER_CACHE_PREFIX = "comm:";
const TIMEOUT_MS = 12000;

/* ---------- Cachés ---------- */

let indexMemory: CommentaryIndex | null = null;
let indexInflight: Promise<CommentaryIndex> | null = null;
const chapterMemory = new Map<string, CommentaryEntry[]>();
const chapterInflight = new Map<string, Promise<CommentaryEntry[]>>();

/** Vacía las cachés en memoria del índice y de capítulos de comentarios. */
export function clearCommentariesCache(): void {
  indexMemory = null;
  chapterMemory.clear();
}

/* ---------- Fetch con timeout ---------- */

async function fetchWithTimeout(url: string, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    if ((err as Error)?.name === "AbortError") throw new Error("Tiempo de espera agotado");
    throw new Error("error de red");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/* ---------- Índice de temporadas ---------- */

function isValidIndex(data: unknown): data is CommentaryIndex {
  return !!data && typeof data === "object" && Array.isArray((data as CommentaryIndex).eras);
}

/** Carga index.json una sola vez (memoria → IndexedDB → red). */
export async function loadCommentariesIndex(signal?: AbortSignal): Promise<CommentaryIndex> {
  if (indexMemory) return indexMemory;
  if (indexInflight) return indexInflight;

  indexInflight = (async (): Promise<CommentaryIndex> => {
    const stored = await idbGet<CommentaryIndex>(INDEX_CACHE_KEY);
    if (isValidIndex(stored)) {
      indexMemory = stored;
      return stored;
    }
    const res = await fetchWithTimeout(INDEX_URL, signal);
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando índice de comentarios`);
    const data: unknown = await res.json();
    if (!isValidIndex(data)) throw new Error("Formato de índice de comentarios no válido");
    indexMemory = data;
    void idbSet(INDEX_CACHE_KEY, data);
    return data;
  })().finally(() => {
    indexInflight = null;
  });

  return indexInflight;
}

/** Fuentes y licencias declaradas en index.json. */
export async function loadCommentarySources(): Promise<CommentarySourceInfo[]> {
  try {
    const index = await loadCommentariesIndex();
    return Array.isArray(index.sources) ? index.sources : [];
  } catch {
    return [];
  }
}

/* ---------- Capítulos de comentarios ---------- */

/** Carga el archivo de un capítulo de una temporada (memoria → IndexedDB → red). */
async function loadChapterEntries(
  era: CommentaryEra,
  bookFile: string,
  chapter: number,
  signal?: AbortSignal
): Promise<CommentaryEntry[]> {
  const key = `${era}/${bookFile}/${chapter}`;
  const cached = chapterMemory.get(key);
  if (cached) return cached;
  const inflight = chapterInflight.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<CommentaryEntry[]> => {
    const idbKey = `${CHAPTER_CACHE_PREFIX}${key}`;
    const stored = await idbGet<CommentaryEntry[] | ChapterFile>(idbKey);
    if (Array.isArray(stored)) {
      chapterMemory.set(key, stored);
      return stored;
    }
    if (stored && typeof stored === "object" && Array.isArray((stored as ChapterFile).entries)) {
      const entries = (stored as ChapterFile).entries as CommentaryEntry[];
      chapterMemory.set(key, entries);
      return entries;
    }
    const res = await fetchWithTimeout(`${BASE}/${era}/${bookFile}/${chapter}.json`, signal);
    if (res.status === 404) {
      chapterMemory.set(key, []);
      return [];
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando comentarios`);
    const data = (await res.json()) as ChapterFile;
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    chapterMemory.set(key, entries);
    void idbSet(idbKey, entries);
    return entries;
  })().finally(() => {
    chapterInflight.delete(key);
  });

  chapterInflight.set(key, promise);
  return promise;
}

/**
 * Devuelve los comentarios del versículo agrupados por temporada (en el orden de index.json)
 * y por autor (en el orden en que aparecen en el capítulo).
 * Incluye las temporadas marcadas como pendientes (p. ej. "Contemporáneo / Acceso Abierto")
 * con `authors: []` para que la UI pueda mostrar su aviso discreto.
 */
export async function loadCommentaryForVerse(
  bookFile: string,
  chapter: number,
  verse: number,
  signal?: AbortSignal
): Promise<CommentaryEraGroup[]> {
  const start = performance.now();
  const index = await loadCommentariesIndex(signal);
  const ch = Number(chapter);
  const v = Number(verse);

  const groups: CommentaryEraGroup[] = [];
  const activeEras = index.eras.filter(
    (era) => !era.pending && Array.isArray(era.books?.[bookFile]) && era.books[bookFile].includes(ch)
  );

  // Solo se piden los archivos de las temporadas que tienen datos para este pasaje.
  const loaded = await Promise.all(
    activeEras.map(async (era) => ({
      era,
      entries: await loadChapterEntries(era.id, bookFile, ch, signal),
    }))
  );

  let totalEntries = 0;
  let seasonsWithData = 0;
  for (const { era, entries } of loaded) {
    const hits = entries.filter((e) => e.from <= v && v <= e.to);
    if (hits.length === 0) continue;
    const byAuthor = new Map<string, CommentaryAuthorGroup>();
    for (const entry of hits) {
      let group = byAuthor.get(entry.author);
      if (!group) {
        group = { name: entry.author, entries: [] };
        byAuthor.set(entry.author, group);
      }
      group.entries.push(entry);
    }
    groups.push({ era: era.id, name: era.name, authors: [...byAuthor.values()] });
    totalEntries += hits.length;
    seasonsWithData += 1;
  }

  // Temporadas vacías/pendientes (sin autores) se añaden al final como aviso discreto.
  for (const era of index.eras) {
    if (era.pending || (era.entries === 0 && !era.books?.[bookFile])) {
      groups.push({
        era: era.id,
        name: era.name,
        pending: true,
        message: era.message || "En preparación",
        authors: [],
      });
    }
  }

  console.debug(
    `[perf] comentarios ${bookFile} ${ch}:${v}: ${(performance.now() - start).toFixed(1)} ms (${totalEntries} entradas, ${seasonsWithData} temporadas)`
  );
  return groups;
}
