/**
 * Cargador del Diccionario bíblico Aquifer (español, offline).
 * Carga bajo demanda: manifest e índice de búsqueda una vez; artículo por fragmento.
 * No usa IndexedDB propio ni servicios externos.
 */
import type { DictionaryEntryType, DictionarySearchEntry } from "./dictionarySearch.ts";

export interface DictionaryAttribution {
  title: string;
  resourceCode: string;
  version: string | null;
  resourceType: string;
  copyright: string;
  adaptation: string;
  adaptationNotice: string;
  license: { name: string; shortName: string; url: string };
  sourceRepository: string;
  language: string;
  sourceCommit: string | null;
  sourceDate: string | null;
  modifications: string[];
}

export interface DictionaryBibleBook {
  name: string;
  usfm: string;
  canonical?: boolean;
  chapters: Record<string, number>;
}

export interface DictionaryManifest {
  generated: string;
  schemaVersion: number;
  source: { repository: string; language: string; version: string | null; commit: string | null; files: string[] };
  attribution: DictionaryAttribution;
  bibleBooks: Record<string, DictionaryBibleBook>;
  stats: Record<string, unknown>;
  duplicateGroups: { primary: string; title: string; duplicates: string[] }[];
  titleCorrectionsCount: number;
  cycles: { ids: string[]; titles: string[] }[];
  brokenLinks: { sourceId: string; sourceTitle: string; targetId: string; label: string }[];
  pureRemissionCycles: { ids: string[]; titles: string[] }[];
  categories: string[];
  shards: string[];
  outputBytes?: number;
  contentHash?: string;
}

export interface DictionaryArticle {
  id: string;
  title: string;
  originalTitle: string;
  h1: string | null;
  aliases: string[];
  titleSource: string;
  titleReason?: string;
  category: string | null;
  type: DictionaryEntryType;
  content: string;
  refs: string[];
  links: string[];
  remissionTarget?: string;
  resolvedTarget?: string;
  brokenTargets: string[];
  duplicateOf?: string;
  cycle?: string[];
  wordCount: number;
  charCount: number;
  source: {
    resourceCode: string;
    contentId: string;
    referenceId: number | null;
    version: string | null;
    language: string;
    sourceFile: string | null;
  };
}

export interface ParsedArticleRef {
  raw: string;
  endRaw: string;
  label: string;
  valid: boolean;
  reason?: string;
  start: { file: string | null; book: number; chapter: number; verse: number };
  end: { file: string | null; book: number; chapter: number; verse: number };
}

const BASE =
  (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/";
const DICT_BASE = `${BASE.replace(/\/$/, "")}/data/dictionary-aquifer`;

let manifestPromise: Promise<DictionaryManifest> | null = null;
let searchPromise: Promise<DictionarySearchEntry[]> | null = null;
const shardCache = new Map<string, Promise<Record<string, DictionaryArticle>>>();
const articleCache = new Map<string, DictionaryArticle>();

async function fetchJson<T>(rel: string): Promise<T> {
  const resp = await fetch(`${DICT_BASE}/${rel}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${rel}`);
  return (await resp.json()) as T;
}

export function loadDictionaryManifest(): Promise<DictionaryManifest> {
  if (!manifestPromise) {
    manifestPromise = fetchJson<DictionaryManifest>("manifest.json").catch((err) => {
      manifestPromise = null;
      throw err;
    });
  }
  return manifestPromise;
}

export function loadDictionarySearchIndex(): Promise<DictionarySearchEntry[]> {
  if (!searchPromise) {
    searchPromise = fetchJson<DictionarySearchEntry[]>("search-index.json").catch((err) => {
      searchPromise = null;
      throw err;
    });
  }
  return searchPromise;
}

export function dictionaryShardFor(id: string): string {
  return String(id ?? "").slice(-2).padStart(2, "0");
}

async function loadShard(shard: string): Promise<Record<string, DictionaryArticle>> {
  let promise = shardCache.get(shard);
  if (!promise) {
    promise = fetchJson<Record<string, DictionaryArticle>>(`articles/${shard}.json`).catch((err) => {
      shardCache.delete(shard);
      throw err;
    });
    shardCache.set(shard, promise);
  }
  return promise;
}

/** Carga un artículo por id; sigue `duplicateOf` si es un duplicado exacto. */
export async function loadDictionaryArticle(id: string, depth = 0): Promise<DictionaryArticle | null> {
  const key = String(id ?? "");
  if (!key) return null;
  const cached = articleCache.get(key);
  if (cached) return cached;
  const shard = await loadShard(dictionaryShardFor(key));
  const article = shard[key] || null;
  if (!article) return null;
  articleCache.set(key, article);
  if (article.duplicateOf && depth < 3) {
    const primary = await loadDictionaryArticle(article.duplicateOf, depth + 1);
    if (primary) return primary;
  }
  return article;
}

/** Limpia cachés en memoria (Diagnóstico / pruebas). */
export function clearDictionaryCache(): void {
  manifestPromise = null;
  searchPromise = null;
  shardCache.clear();
  articleCache.clear();
}

/* ---------- Referencias bíblicas (BBCCCVVV) ---------- */

export function parseBagRef(raw: string): { book: number; chapter: number; verse: number; raw: string } | null {
  const s = String(raw ?? "").trim();
  if (!/^\d{8}$/.test(s)) return null;
  const book = Number(s.slice(0, 2));
  const chapter = Number(s.slice(2, 5));
  const verse = Number(s.slice(5, 8));
  if (!book || !chapter || !verse) return null;
  return { book, chapter, verse, raw: s };
}

export function validateArticleRef(
  ref: { book: number; chapter: number; verse: number } | null,
  books: Record<string, DictionaryBibleBook>
): { valid: boolean; file: string | null; name: string; reason?: string } {
  if (!ref) return { valid: false, file: null, name: "Referencia", reason: "invalid-format" };
  const file = String(ref.book).padStart(2, "0");
  const book = books[file];
  if (ref.book < 1 || ref.book > 66) {
    return { valid: false, file: null, name: book?.name || `Libro ${ref.book}`, reason: "outside-66-books" };
  }
  if (!book) return { valid: false, file: null, name: `Libro ${ref.book}`, reason: "unknown-book" };
  const maxVerse = book.chapters?.[String(ref.chapter)];
  if (!maxVerse) return { valid: false, file, name: book.name, reason: "unknown-chapter" };
  if (ref.verse > maxVerse) return { valid: false, file, name: book.name, reason: "unknown-verse" };
  return { valid: true, file, name: book.name };
}

export function articleRefLabel(
  start: { book: number; chapter: number; verse: number } | null,
  end: { book: number; chapter: number; verse: number } | null,
  books: Record<string, DictionaryBibleBook>
): string {
  if (!start) return "";
  const a = validateArticleRef(start, books);
  let label = `${a.name} ${start.chapter}:${start.verse}`;
  if (end && (end.book !== start.book || end.chapter !== start.chapter || end.verse !== start.verse)) {
    const b = validateArticleRef(end, books);
    if (end.book === start.book && end.chapter === start.chapter) label += `–${end.verse}`;
    else label += `–${b.name} ${end.chapter}:${end.verse}`;
  }
  return label;
}

/** Convierte una referencia compacta ("01001001" o "start-end") en datos navegables. */
export function parseArticleRef(raw: string, books: Record<string, DictionaryBibleBook>): ParsedArticleRef | null {
  const [startRaw, endRawRaw] = String(raw ?? "").split("-");
  const start = parseBagRef(startRaw);
  if (!start) return null;
  const end = parseBagRef(endRawRaw || startRaw) || start;
  const vs = validateArticleRef(start, books);
  const ve = validateArticleRef(end, books);
  const label = articleRefLabel(start, end, books);
  return {
    raw: start.raw,
    endRaw: end.raw,
    label,
    valid: vs.valid && ve.valid,
    reason: vs.valid ? (ve.valid ? undefined : ve.reason) : vs.reason,
    start: { file: vs.file, book: start.book, chapter: start.chapter, verse: start.verse },
    end: { file: ve.file, book: end.book, chapter: end.chapter, verse: end.verse },
  };
}
