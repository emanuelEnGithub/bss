import type { Segment } from "./types";
import { idbGet, idbSet } from "./cache/idb.ts";
import { loadRV1909Chapter, loadRV1909Index } from "./rv1909Loader.ts";

export type Complexity = "compleja" | "comun" | "simple";

export interface VersionMeta {
  id: string;
  name: string;
  shortName: string;
  year: string;
  license: string;
  complexity: Complexity;
}

export interface VersionBookEntry {
  file: string;
  bookName: string;
  chapters: number[];
}

export interface VersionIndex {
  id: string;
  books: VersionBookEntry[];
  missing: string[];
}

const MANIFEST_URL = "/data/versions/manifest.json";
const MANIFEST_KEY = "versions:manifest";
const INDEX_KEY_PREFIX = "versions:index:";
const CHAPTER_KEY_PREFIX = "versions:ch:";

let manifestMemory: VersionMeta[] | null = null;
let manifestInflight: Promise<VersionMeta[]> | null = null;
const indexMemory = new Map<string, VersionIndex>();
const chapterMemory = new Map<string, Segment[]>();

/** Manifiesto de versiones (con caché en memoria + IndexedDB). */
export async function loadVersionsManifest(): Promise<VersionMeta[]> {
  if (manifestMemory) return manifestMemory;
  if (manifestInflight) return manifestInflight;
  manifestInflight = (async () => {
    const stored = await idbGet<VersionMeta[]>(MANIFEST_KEY);
    if (Array.isArray(stored) && stored.length > 0) {
      manifestMemory = stored;
      return stored;
    }
    const resp = await fetch(MANIFEST_URL);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando manifest.json de versiones`);
    const data = (await resp.json()) as VersionMeta[];
    if (!Array.isArray(data)) throw new Error("manifest.json de versiones no es una lista");
    manifestMemory = data;
    void idbSet(MANIFEST_KEY, data);
    return data;
  })().finally(() => {
    manifestInflight = null;
  });
  return manifestInflight;
}

export function versionById(manifest: VersionMeta[], id: string): VersionMeta | undefined {
  return manifest.find((v) => v.id === id);
}

/** Índice de una versión: libros y capítulos disponibles; faltantes marcados. */
export async function loadVersionIndex(versionId: string): Promise<VersionIndex> {
  const cached = indexMemory.get(versionId);
  if (cached) return cached;

  if (versionId === "rv1909") {
    const entries = await loadRV1909Index();
    const idx: VersionIndex = {
      id: "rv1909",
      books: entries.map((e) => ({ file: e.file, bookName: e.bookName, chapters: e.chapters })),
      missing: [],
    };
    indexMemory.set(versionId, idx);
    return idx;
  }

  const key = `${INDEX_KEY_PREFIX}${versionId}`;
  const stored = await idbGet<VersionIndex>(key);
  if (stored && Array.isArray(stored.books)) {
    indexMemory.set(versionId, stored);
    return stored;
  }
  const resp = await fetch(`/data/versions/${versionId}/index.json`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando índice de ${versionId}`);
  const idx = (await resp.json()) as VersionIndex;
  indexMemory.set(versionId, idx);
  void idbSet(key, idx);
  return idx;
}

function isGzip(buf: Uint8Array): boolean {
  return buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

/** Descomprime gzip en runtime (DecompressionStream) o acepta JSON plano si el servidor ya descomprimió. */
export async function parseMaybeGzipJson<T>(buf: Uint8Array): Promise<T> {
  if (!isGzip(buf)) {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream no disponible en este navegador");
  }
  const stream = new Blob([buf as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  const text = await new Response(stream).text();
  return JSON.parse(text) as T;
}

/**
 * Carga un capítulo de una versión (JSON gzip por capítulo, bajo demanda, caché en memoria e IndexedDB).
 * Devuelve null si el libro o capítulo no existe en esa versión.
 */
export async function loadVersionChapter(
  versionId: string,
  bookFile: string,
  chapter: number
): Promise<Segment[] | null> {
  if (versionId === "rv1909") {
    try {
      return await loadRV1909Chapter(bookFile, chapter);
    } catch (err) {
      if (String((err as Error).message || err).startsWith("HTTP 404")) return null;
      throw err;
    }
  }

  const key = `${versionId}:${bookFile}_${chapter}`;
  const inMemory = chapterMemory.get(key);
  if (inMemory) return inMemory;

  const idbKey = `${CHAPTER_KEY_PREFIX}${key}`;
  const stored = await idbGet<Segment[]>(idbKey);
  if (Array.isArray(stored)) {
    chapterMemory.set(key, stored);
    return stored;
  }

  const resp = await fetch(`/data/versions/${versionId}/${bookFile}_${chapter}.json.gz`);
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`HTTP ${resp.status} cargando ${versionId} ${bookFile}_${chapter}`);
  const buf = new Uint8Array(await resp.arrayBuffer());
  const segments = await parseMaybeGzipJson<Segment[]>(buf);
  if (!Array.isArray(segments)) throw new Error(`El capítulo ${key} no es una lista`);
  chapterMemory.set(key, segments);
  void idbSet(idbKey, segments);
  return segments;
}

/** Vacía las cachés en memoria (los datos de IndexedDB los limpia el llamador). */
export function clearVersionMemoryCache(): void {
  chapterMemory.clear();
  indexMemory.clear();
}
