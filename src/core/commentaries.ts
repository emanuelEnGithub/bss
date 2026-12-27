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
  /** Idioma del texto mostrado: "es" si hay text_es; "en" en caso contrario. */
  lang?: "es" | "en";
  /** Alcance de la entrada: versículo o capítulo completo. */
  scope?: "verse" | "chapter";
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

/* ---------- Normalización y deduplicación de obras ---------- */

const CATENA_WORK = "Catena Aurea: los Evangelios según los Padres";
const JFB_AUTHOR = "Robert Jamieson, A. R. Fausset y David Brown";
const JFB_WORK = "Comentario crítico y explicativo de toda la Biblia (JFB)";

function normalizeWorkKey(work: string): string {
  return String(work ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function commentaryLang(entry: CommentaryEntry): "es" | "en" {
  return entry.lang || (entry.text_es ? "es" : "en");
}

function commentaryFamily(entry: CommentaryEntry): string | null {
  const work = normalizeWorkKey(entry.work);
  if (work.startsWith("catena aurea")) return "catena";
  if (
    work.startsWith("a commentary critical and explanatory on the old and new testaments") ||
    work.includes("comentario critico y explicativo de toda la biblia")
  ) {
    return "jfb";
  }
  return null;
}

/** Normaliza autor/obra de ediciones inglesas que duplican una obra ya traducida al español. */
function canonicalCommentaryEntry(entry: CommentaryEntry): CommentaryEntry {
  const work = normalizeWorkKey(entry.work);
  if (work.startsWith("catena aurea commentary on the four gospels")) {
    return { ...entry, author: "Tomás de Aquino", work: CATENA_WORK };
  }
  if (work.startsWith("a commentary critical and explanatory on the old and new testaments")) {
    return { ...entry, author: JFB_AUTHOR, work: JFB_WORK };
  }
  return entry;
}

function commentaryPlainText(entry: CommentaryEntry): string {
  return String(entry.text_es || entry.text_en || entry.html || "")
    .replace(/<[^>]*>/g, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function textShingles(text: string): Set<string> {
  const words = text.split(" ").filter(Boolean);
  if (words.length < 5) return new Set([words.join(" ")]);
  const out = new Set<string>();
  for (let i = 0; i <= words.length - 5; i++) out.add(words.slice(i, i + 5).join(" "));
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) if (b.has(item)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/**
 * Filtra las entradas de un capítulo que aplican al versículo, normaliza las
 * ediciones inglesas duplicadas (Catena Aurea, JFB) y elimina duplicados:
 * - Si una obra tiene edición española para el versículo, se descarta la inglesa.
 * - Se descartan entradas con texto casi idéntico (Jaccard >= 0.75) y rango solapado,
 *   conservando la de rango más específico.
 */
export function dedupeCommentaryEntries(entries: CommentaryEntry[], verse: number): CommentaryEntry[] {
  const hits = entries
    .filter((e) => e.from <= verse && verse <= e.to)
    .map(canonicalCommentaryEntry);

  const spanishFamilies = new Set<string>();
  for (const entry of hits) {
    const family = commentaryFamily(entry);
    if (family && commentaryLang(entry) === "es") spanishFamilies.add(family);
  }
  const candidates = hits.filter((entry) => {
    const family = commentaryFamily(entry);
    return !(family && spanishFamilies.has(family) && commentaryLang(entry) !== "es");
  });

  const sorted = candidates
    .slice()
    .sort(
      (a, b) =>
        a.to - a.from - (b.to - b.from) ||
        a.from - b.from ||
        a.author.localeCompare(b.author, "es") ||
        a.work.localeCompare(b.work, "es")
    );

  const kept: CommentaryEntry[] = [];
  const texts = new Map<CommentaryEntry, string>();
  const shingles = new Map<CommentaryEntry, Set<string>>();
  const textOf = (entry: CommentaryEntry): string => {
    let text = texts.get(entry);
    if (text === undefined) {
      text = commentaryPlainText(entry);
      texts.set(entry, text);
    }
    return text;
  };
  const shinglesOf = (entry: CommentaryEntry, text: string): Set<string> => {
    let set = shingles.get(entry);
    if (!set) {
      set = textShingles(text);
      shingles.set(entry, set);
    }
    return set;
  };

  for (const entry of sorted) {
    const text = textOf(entry);
    if (!text) {
      kept.push(entry);
      continue;
    }
    let duplicate = false;
    for (const prev of kept) {
      if (entry.from > prev.to || prev.from > entry.to) continue;
      const prevText = textOf(prev);
      if (!prevText) continue;
      const shorter = Math.min(text.length, prevText.length);
      const longer = Math.max(text.length, prevText.length);
      if (longer === 0 || shorter / longer < 0.5) continue;
      if (text === prevText || jaccard(shinglesOf(entry, text), shinglesOf(prev, prevText)) >= 0.75) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) kept.push(entry);
  }

  return kept.sort(
    (a, b) =>
      a.author.localeCompare(b.author, "es") ||
      a.from - b.from ||
      a.to - b.to ||
      a.work.localeCompare(b.work, "es")
  );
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
    const hits = dedupeCommentaryEntries(entries, v);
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
