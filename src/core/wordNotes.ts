/**
 * Marcadores / notas de palabra en IndexedDB (almacén `word_notes` de `bbs-cache`).
 * Modelo listo para la tarjeta flotante de la Etapa 4: guarda el rango de
 * caracteres seleccionado, su texto, la referencia y una nota editable.
 */
import { STORE_WORD_NOTES, storeDelete, storeGetAll, storePut } from "./cache/idb.ts";

export interface WordBookmark {
  id: string;
  versionId: string;
  bookFile?: string;
  chapter?: number;
  segmentId: string;
  ref: string;
  verse?: number | null;
  start: number;
  end: number;
  text: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface WordBookmarkInput {
  versionId: string;
  bookFile?: string;
  chapter?: number;
  segmentId: string;
  ref: string;
  verse?: number | null;
  start: number;
  end: number;
  text: string;
  note?: string;
}

const bookmarks = new Map<string, WordBookmark>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let idSeq = 0;

function newBookmarkId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) {
    try {
      return c.randomUUID();
    } catch {
      /* contador */
    }
  }
  idSeq += 1;
  return `wn-${Date.now().toString(36)}-${idSeq}`;
}

function findExisting(versionId: string, segmentId: string, start: number, end: number): WordBookmark | undefined {
  for (const bookmark of bookmarks.values()) {
    if (
      bookmark.versionId === versionId &&
      bookmark.segmentId === segmentId &&
      bookmark.start === start &&
      bookmark.end === end
    ) {
      return bookmark;
    }
  }
  return undefined;
}

export function ensureWordNotesLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = storeGetAll<WordBookmark>(STORE_WORD_NOTES)
      .then((list) => {
        for (const item of list) {
          if (!item || typeof item.id !== "string") continue;
          bookmarks.set(item.id, { ...item, note: typeof item.note === "string" ? item.note : "" });
        }
        loaded = true;
      })
      .catch((err) => {
        console.error("No se pudieron cargar los marcadores:", err);
        loaded = true;
      });
  }
  return loadPromise;
}

export function isWordNotesLoaded(): boolean {
  return loaded;
}

export function listWordBookmarks(): WordBookmark[] {
  return [...bookmarks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function findWordBookmark(
  versionId: string,
  segmentId: string,
  start: number,
  end: number
): WordBookmark | undefined {
  return findExisting(versionId, segmentId, start, end);
}

export function getWordBookmark(id: string): WordBookmark | undefined {
  return bookmarks.get(id);
}

/** Crea un marcador o actualiza el existente para el mismo versículo y rango. */
export async function saveWordBookmark(
  input: WordBookmarkInput
): Promise<{ bookmark: WordBookmark; created: boolean }> {
  await ensureWordNotesLoaded();
  const existing = findExisting(input.versionId, input.segmentId, input.start, input.end);
  const now = Date.now();
  const bookmark: WordBookmark = existing
    ? {
        ...existing,
        bookFile: input.bookFile ?? existing.bookFile,
        chapter: input.chapter ?? existing.chapter,
        ref: input.ref,
        verse: input.verse ?? existing.verse ?? null,
        text: input.text,
        note: typeof input.note === "string" ? input.note : existing.note,
        updatedAt: now,
      }
    : {
        id: newBookmarkId(),
        versionId: input.versionId,
        bookFile: input.bookFile,
        chapter: input.chapter,
        segmentId: input.segmentId,
        ref: input.ref,
        verse: input.verse ?? null,
        start: input.start,
        end: input.end,
        text: input.text,
        note: input.note ?? "",
        createdAt: now,
        updatedAt: now,
      };
  bookmarks.set(bookmark.id, bookmark);
  await storePut(STORE_WORD_NOTES, bookmark);
  return { bookmark, created: !existing };
}

export async function updateWordBookmarkNote(id: string, note: string): Promise<WordBookmark | undefined> {
  await ensureWordNotesLoaded();
  const existing = bookmarks.get(id);
  if (!existing) return undefined;
  const bookmark: WordBookmark = { ...existing, note, updatedAt: Date.now() };
  bookmarks.set(id, bookmark);
  await storePut(STORE_WORD_NOTES, bookmark);
  return bookmark;
}

export async function deleteWordBookmark(id: string): Promise<void> {
  await ensureWordNotesLoaded();
  if (!bookmarks.delete(id)) return;
  await storeDelete(STORE_WORD_NOTES, id);
}
