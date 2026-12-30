import { loadRV1909Index } from "../core/rv1909Loader.ts";
import { resolveVersion } from "../core/vault/refs.ts";
import { verseKeyFromRefText, verseKeyFromSegmentId } from "../core/vault/store.ts";
import {
  loadVersions,
  loadVersionChapter,
  type VersionInfo,
} from "../core/versionLoader.ts";
import { emit } from "./bus.ts";
import {
  state,
  LOAD_TIMEOUT_MS,
  type BookEntry,
  type Segment,
} from "./state.ts";

/** Utilidades de datos y carga compartidas (índice, versiones, capítulos y caché en memoria). */

export function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timeoutId: number | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error("Tiempo de espera agotado")), ms);
  });
  return Promise.race([promise, timeout]).then((result) => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    return result;
  });
}

export function isDebug(): boolean {
  return new URLSearchParams(location.search).get("debug") === "1";
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

export function bookEntry(file: string): BookEntry | undefined {
  return state.books.find((b) => b.file === file);
}

export function prevChapterRef(file: string, chapter: number): { file: string; chapter: number } | null {
  const idx = state.books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = state.books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx > 0) return { file, chapter: book.chapters[chIdx - 1] };
  if (idx > 0) {
    const prevBook = state.books[idx - 1];
    return { file: prevBook.file, chapter: prevBook.chapters[prevBook.chapters.length - 1] };
  }
  return null;
}

export function nextChapterRef(file: string, chapter: number): { file: string; chapter: number } | null {
  const idx = state.books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = state.books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx < book.chapters.length - 1) return { file, chapter: book.chapters[chIdx + 1] };
  if (idx < state.books.length - 1) {
    const nextBook = state.books[idx + 1];
    return { file: nextBook.file, chapter: nextBook.chapters[0] };
  }
  return null;
}

export async function ensureBooks(): Promise<BookEntry[]> {
  if (state.books.length > 0) return state.books;
  if (!state.booksPromise) {
    state.booksPromise = withTimeout(loadRV1909Index(), LOAD_TIMEOUT_MS)
      .then((loaded) => {
        state.books = loaded;
        return loaded;
      })
      .catch((err) => {
        state.booksPromise = null;
        throw err;
      });
  }
  return state.booksPromise;
}

/** Clave de caché en memoria: una entrada por versión, libro y capítulo. */
export function chapterKey(
  bookFile: string,
  chapter: number,
  versionId: string = state.currentVersionId
): string {
  return `${versionId}_${bookFile}_${chapter}`;
}

export function versionInfo(id: string = state.currentVersionId): VersionInfo | undefined {
  return state.versions.find((v) => v.id === id);
}

export function versionLabel(versionId: string = state.currentVersionId): string {
  return versionInfo(versionId)?.shortName || "RV1909";
}

/** Aviso claro cuando la versión actual no trae el pasaje pedido. */
export function passageUnavailableMessage(versionId: string = state.currentVersionId): string {
  return `Este pasaje no está disponible en ${versionLabel(versionId)}`;
}

/** Busca el id de segmento por número de versículo dentro de un capítulo ya cargado. */
export function findSegmentIdByNumber(segments: Segment[], verse: number): string | null {
  if (!Number.isFinite(verse) || verse < 1) return null;
  return segments.find((s) => s.number === verse)?.id ?? null;
}

/**
 * Id real de segmento para un número de versículo en la versión pedida (con caché de capítulo).
 * Los ids cambian entre versiones (RV1909 solo cifras, BES/RV1865/Oso/VBL/BLM con prefijo),
 * así que nunca se debe asumir el id de otra versión.
 */
export async function resolveSegmentIdByNumber(
  bookFile: string,
  chapter: number,
  verse: number,
  versionId: string = state.currentVersionId,
  loader: (file: string, chapter: number, versionId: string) => Promise<Segment[]> = loadChapter
): Promise<string | null> {
  if (!Number.isFinite(verse) || verse < 1) return null;
  try {
    const segments = await loader(bookFile, chapter, versionId);
    return findSegmentIdByNumber(segments, verse);
  } catch {
    return null;
  }
}

export function complexityLabel(complexity: string): string {
  if (complexity === "simple") return "Simple";
  if (complexity === "comun") return "Común";
  return "Compleja";
}

export async function ensureVersions(): Promise<VersionInfo[]> {
  if (state.versions.length > 0) return state.versions;
  if (!state.versionsPromise) {
    state.versionsPromise = withTimeout(loadVersions(), LOAD_TIMEOUT_MS)
      .then((loaded) => {
        state.versions = loaded;
        emit("versions:loaded");
        return loaded;
      })
      .catch((err) => {
        state.versionsPromise = null;
        throw err;
      });
  }
  return state.versionsPromise;
}

export async function loadChapter(
  bookFile: string,
  chapter: number,
  versionId: string = state.currentVersionId
): Promise<Segment[]> {
  const key = chapterKey(bookFile, chapter, versionId);
  const cached = state.chapterCache.get(key);
  if (cached) return cached;
  const segments = await loadVersionChapter(versionId, bookFile, chapter);
  state.chapterCache.set(key, segments);
  return segments;
}

export function refForSegment(segmentId: string): string {
  for (const segs of state.chapterCache.values()) {
    const seg = segs.find((s) => s.id === segmentId);
    if (seg) return seg.ref;
  }
  return "";
}

/** Clave de versículo y versión actual para la nota de un segmento visible. */
export function verseNoteContext(segmentId: string): { verseKey: string | null; versionId: string | null } {
  const verseKey = verseKeyFromRefText(refForSegment(segmentId)) || verseKeyFromSegmentId(segmentId);
  const versionId = resolveVersion(state.currentVersionId)?.code || null;
  return { verseKey, versionId };
}
