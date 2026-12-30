/**
 * Persistencia de marcas de capítulo (leído / favorito) en IndexedDB
 * (almacén `chapter_marks` de `bbs-cache`, con respaldo en memoria +
 * localStorage si IndexedDB no está disponible) y caché síncrona para pintar
 * los botones al cargar el capítulo. Las escrituras se encadenan para
 * conservar el orden.
 */
import { STORE_CHAPTER_MARKS, storeDelete, storeGetAll, storePut } from "./cache/idb.ts";

export interface ChapterMark {
  key: string;
  versionId: string;
  bookFile: string;
  bookName?: string;
  chapter: number;
  readAt: number | null;
  favoritedAt: number | null;
  updatedAt: number;
}

export interface ChapterMarkChange {
  key: string;
  versionId: string;
  bookFile: string;
  chapter: number;
}

type ChapterMarkListener = (change: ChapterMarkChange) => void;

const cache = new Map<string, ChapterMark>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();
const changeListeners = new Set<ChapterMarkListener>();

/** Suscripción a mutaciones de marcas (la feature la reenvía al bus). */
export function onChapterMarksChanged(listener: ChapterMarkListener): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function notifyChapterMarkChanged(mark: ChapterMarkChange): void {
  const change: ChapterMarkChange = {
    key: mark.key,
    versionId: mark.versionId,
    bookFile: mark.bookFile,
    chapter: mark.chapter,
  };
  for (const listener of [...changeListeners]) {
    try {
      listener(change);
    } catch (err) {
      console.error(err);
    }
  }
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeChapter(value: unknown): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeTime(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

export function chapterMarkKey(versionId: string, bookFile: string, chapter: number): string {
  return `${versionId}|${bookFile}|${chapter}`;
}

/** Normaliza un registro del almacén; devuelve null si faltan claves o no hay marcas activas. */
export function normalizeChapterMark(raw: unknown): ChapterMark | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  let versionId = cleanText(r.versionId);
  let bookFile = cleanText(r.bookFile);
  let chapter = normalizeChapter(r.chapter);
  if ((!versionId || !bookFile || !chapter) && typeof r.key === "string") {
    const parts = r.key.split("|");
    if (parts.length >= 3) {
      if (!versionId) versionId = cleanText(parts[0]);
      if (!bookFile) bookFile = cleanText(parts[1]);
      if (!chapter) chapter = normalizeChapter(parts[2]);
    }
  }
  if (!versionId || !bookFile || !chapter) return null;
  const readAt = normalizeTime(r.readAt);
  const favoritedAt = normalizeTime(r.favoritedAt);
  if (readAt === null && favoritedAt === null) return null;
  const updatedRaw = Number(r.updatedAt);
  const updatedAt =
    Number.isFinite(updatedRaw) && updatedRaw > 0
      ? Math.trunc(updatedRaw)
      : Math.max(readAt ?? 0, favoritedAt ?? 0, Date.now());
  const mark: ChapterMark = {
    key: chapterMarkKey(versionId, bookFile, chapter),
    versionId,
    bookFile,
    chapter,
    readAt,
    favoritedAt,
    updatedAt,
  };
  const bookName = cleanText(r.bookName);
  if (bookName) mark.bookName = bookName;
  return mark;
}

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  writeChain = writeChain.then(task, task).catch(() => {});
  return writeChain;
}

function persistMark(key: string, mark: ChapterMark | null): Promise<void> {
  return enqueueWrite(async () => {
    if (mark) await storePut(STORE_CHAPTER_MARKS, mark);
    else await storeDelete(STORE_CHAPTER_MARKS, key);
  });
}

/* ---------- Carga ---------- */

export function ensureChapterMarksLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const stored = await storeGetAll<ChapterMark>(STORE_CHAPTER_MARKS);
      for (const raw of stored) {
        const mark = normalizeChapterMark(raw);
        if (mark) cache.set(mark.key, mark);
      }
    } catch {
      // Sin IndexedDB ni localStorage: las marcas siguen en memoria.
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isChapterMarksLoaded(): boolean {
  return loaded;
}

/** Recarga desde el almacén (pruebas / recuperación). */
export async function reloadChapterMarks(): Promise<void> {
  if (loadPromise) {
    try {
      await loadPromise;
    } catch {
      /* ignora */
    }
  }
  loaded = false;
  loadPromise = null;
  cache.clear();
  await ensureChapterMarksLoaded();
}

/* ---------- Lecturas síncronas ---------- */

export function getChapterMark(
  versionId: string,
  bookFile: string,
  chapter: number
): ChapterMark | undefined {
  const vid = cleanText(versionId);
  const file = cleanText(bookFile);
  const ch = normalizeChapter(chapter);
  if (!vid || !file || !ch) return undefined;
  return cache.get(chapterMarkKey(vid, file, ch));
}

export function isChapterRead(versionId: string, bookFile: string, chapter: number): boolean {
  return getChapterMark(versionId, bookFile, chapter)?.readAt != null;
}

export function isChapterFavorite(versionId: string, bookFile: string, chapter: number): boolean {
  return getChapterMark(versionId, bookFile, chapter)?.favoritedAt != null;
}

export function listReadChapters(): ChapterMark[] {
  return [...cache.values()]
    .filter((mark) => mark.readAt != null)
    .sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0) || b.updatedAt - a.updatedAt);
}

export function listFavoriteChapters(): ChapterMark[] {
  return [...cache.values()]
    .filter((mark) => mark.favoritedAt != null)
    .sort((a, b) => (b.favoritedAt ?? 0) - (a.favoritedAt ?? 0) || b.updatedAt - a.updatedAt);
}

/* ---------- Escrituras ---------- */

function buildMark(
  versionId: string,
  bookFile: string,
  chapter: number,
  readAt: number | null,
  favoritedAt: number | null,
  updatedAt: number,
  bookName: string | undefined,
  prev: ChapterMark | undefined
): ChapterMark | null {
  if (readAt === null && favoritedAt === null) return null;
  const mark: ChapterMark = {
    key: chapterMarkKey(versionId, bookFile, chapter),
    versionId,
    bookFile,
    chapter,
    readAt,
    favoritedAt,
    updatedAt,
  };
  const name = cleanText(bookName) || prev?.bookName || "";
  if (name) mark.bookName = name;
  return mark;
}

/** Marca o desmarca un capítulo como leído; conserva el estado de favorito. */
export async function markChapterRead(
  versionId: string,
  bookFile: string,
  chapter: number,
  read: boolean,
  bookName?: string
): Promise<ChapterMark | null> {
  if (!loaded) await ensureChapterMarksLoaded();
  const vid = cleanText(versionId);
  const file = cleanText(bookFile);
  const ch = normalizeChapter(chapter);
  if (!vid || !file || !ch) return null;
  const key = chapterMarkKey(vid, file, ch);
  const prev = cache.get(key);
  if (read && prev?.readAt != null) return prev;
  if (!read && !prev) return null;
  if (!read && prev?.readAt == null) return prev ?? null;
  const now = Date.now();
  const readAt = read ? prev?.readAt ?? now : null;
  const next = buildMark(vid, file, ch, readAt, prev?.favoritedAt ?? null, now, bookName, prev);
  if (!next) {
    cache.delete(key);
    await persistMark(key, null);
    notifyChapterMarkChanged({ key, versionId: vid, bookFile: file, chapter: ch });
    return null;
  }
  cache.set(key, next);
  notifyChapterMarkChanged({
    key: next.key,
    versionId: next.versionId,
    bookFile: next.bookFile,
    chapter: next.chapter,
  });
  await persistMark(key, next);
  return next;
}

/** Alterna el favorito de un capítulo; conserva el estado de leído. */
export async function toggleChapterFavorite(
  versionId: string,
  bookFile: string,
  chapter: number,
  bookName?: string
): Promise<ChapterMark | null> {
  if (!loaded) await ensureChapterMarksLoaded();
  const vid = cleanText(versionId);
  const file = cleanText(bookFile);
  const ch = normalizeChapter(chapter);
  if (!vid || !file || !ch) return null;
  const key = chapterMarkKey(vid, file, ch);
  const prev = cache.get(key);
  const now = Date.now();
  const favoritedAt = prev?.favoritedAt != null ? null : now;
  const next = buildMark(vid, file, ch, prev?.readAt ?? null, favoritedAt, now, bookName, prev);
  if (!next) {
    cache.delete(key);
    await persistMark(key, null);
    notifyChapterMarkChanged({ key, versionId: vid, bookFile: file, chapter: ch });
    return null;
  }
  cache.set(key, next);
  notifyChapterMarkChanged({
    key: next.key,
    versionId: next.versionId,
    bookFile: next.bookFile,
    chapter: next.chapter,
  });
  await persistMark(key, next);
  return next;
}
