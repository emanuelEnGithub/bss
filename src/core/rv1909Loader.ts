import type { Corpus, Document, Segment } from "./types";
import { idbGet, idbSet } from "./cache/idb.ts";

const RV1909_BASE = "/data/rv1909/spa";
const INDEX_URL = `${RV1909_BASE}/index.json`;
const METADATA_URL = `${RV1909_BASE}/metadata.json`;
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

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scopeValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") out.push(item);
  }
  return out;
}

/** Valida y normaliza el índice compacto [{ file, bookName, chapters }]. */
export function normalizeRV1909Index(value: unknown): RVBookIndexEntry[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const entries: RVBookIndexEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { file, bookName, chapters } = item;
    if (typeof file !== "string" || !/^\d+$/.test(file)) return null;
    if (typeof bookName !== "string" || !bookName.trim()) return null;
    if (!Array.isArray(chapters) || chapters.length === 0) return null;
    const numbers: number[] = [];
    for (const ch of chapters) {
      if (typeof ch !== "number" || !Number.isInteger(ch) || ch < 1) return null;
      numbers.push(ch);
    }
    entries.push({ file, bookName, chapters: numbers });
  }
  return entries;
}

/** Deriva el índice compacto desde metadata.json (respaldo si falta index.json). */
export function parseRV1909IndexMetadata(metadata: unknown): RVBookIndexEntry[] {
  const burrito =
    isRecord(metadata) && isRecord(metadata.scripture_burrito) ? metadata.scripture_burrito : null;
  const ingredients = burrito && isRecord(burrito.ingredients) ? burrito.ingredients : null;
  if (!ingredients) {
    throw new Error("metadata.json no contiene scripture_burrito.ingredients");
  }

  const bookMap = new Map<string, { bookName: string; chapters: Set<number> }>();

  for (const [file, info] of Object.entries(ingredients)) {
    // Solo archivos de contenido bíblico: json/XX.content.json
    if (!/^json\/\d+\.content\.json$/.test(file)) continue;
    if (!isRecord(info) || !isRecord(info.scope)) continue;

    const scopeEntries = Object.values(info.scope).flatMap(scopeValues);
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
 * Carga el índice de libros desde index.json (compacto) y usa metadata.json como respaldo.
 */
export async function loadRV1909Index(): Promise<RVBookIndexEntry[]> {
  if (indexMemory) return indexMemory;
  if (indexInflight) return indexInflight;
  indexInflight = (async (): Promise<RVBookIndexEntry[]> => {
    const stored = normalizeRV1909Index(await idbGet<unknown>(INDEX_CACHE_KEY));
    if (stored) {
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
  try {
    const resp = await fetch(INDEX_URL);
    if (resp.ok) {
      const entries = normalizeRV1909Index(await resp.json());
      if (entries) return entries;
    }
  } catch {
    // Si el índice compacto falta o falla, se usa metadata.json como respaldo.
  }

  const resp = await fetch(METADATA_URL);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando metadata.json`);
  return parseRV1909IndexMetadata(await resp.json());
}

/**
 * Limpia el contenido de un versículo: quita etiquetas HTML, &nbsp;,
 * marcadores ^{...}, número de versículo inicial y normaliza espacios.
 */
function cleanContent(raw: string): string {
  let text = String(raw ?? "");
  text = text.replace(/<[^>]*>/g, ""); // quitar etiquetas HTML
  text = text.replace(/&nbsp;/g, " "); // quitar &nbsp;
  text = text.replace(/\{[^}]*}\s*/g, ""); // quitar marcadores ^{...}
  text = text.replace(/^\s*\d+\s+/, ""); // quitar número de versículo inicial
  text = text.replace(/\s+/g, " ").trim(); // normalizar espacios
  return text;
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
 * Carga un libro específico y lo agrupa por capítulo.
 */
export async function loadRV1909Book(file: string): Promise<RVBook> {
  const resp = await fetch(`${RV1909_BASE}/json/${file}`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${file}`);
  const verses = await resp.json();

  if (!Array.isArray(verses)) {
    throw new Error(`El contenido de ${file} no es un array`);
  }

  const chapterMap = new Map<number, Segment[]>();
  let bookName = "";

  for (const v of verses) {
    const id = v.content_id || v.index_reference || `rv1909-${Math.random()}`;
    const ref = v.title || "";
    if (!bookName) bookName = bookNameFromScope(ref);

    const { chapter, verse: verseNum } = parseIndexReference(v.index_reference);
    const text = cleanContent(v.content);

    const segment: Segment = {
      id,
      ref,
      text,
      order: verseNum,
      number: verseNum,
    };

    const existing = chapterMap.get(chapter);
    if (existing) {
      existing.push(segment);
    } else {
      chapterMap.set(chapter, [segment]);
    }
  }

  // Ordenar segmentos dentro de cada capítulo por número de versículo
  for (const segs of chapterMap.values()) {
    segs.sort((a, b) => a.number - b.number);
  }

  const chapters: Chapter[] = Array.from(chapterMap.entries())
    .map(([number, segments]) => ({ number, segments }))
    .sort((a, b) => a.number - b.number);

  return { file, bookName, chapters };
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
