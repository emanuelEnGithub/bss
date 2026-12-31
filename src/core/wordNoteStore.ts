/**
 * Persistencia de notas de palabra: almacén IndexedDB `word_notes` (con
 * respaldo en memoria + localStorage si IndexedDB no está disponible), caché
 * síncrona para pintar subrayados y diario síncrono para no perder lo escrito
 * si la app se cierra antes de que termine la escritura.
 */
import { STORE_WORD_NOTES, storeDelete, storeGetAll, storePut } from "./cache/idb.ts";
import { normalizeQuery } from "./search/text.ts";
import { extractTags, parseLinks } from "./vault/markdown.ts";
import { normalizeName, parseRefTarget, resolveVersion, type ParsedRef } from "./vault/refs.ts";
import { displayTitle, parseVaultSearch, type VaultSearchFilters } from "./vault/store.ts";
import {
  findWordNoteInRange,
  formatWordNoteRef,
  newWordNoteId,
  normalizeWordNote,
  parseSegmentLocation,
  type WordNote,
  type WordNoteInput,
} from "./wordNotes.ts";

const JOURNAL_KEY = "bbs-word-notes-journal";

const cache = new Map<string, WordNote>();
let loaded = false;
let loadPromise: Promise<void> | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

/* ---------- Diario síncrono (recuperación tras cierre) ---------- */

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readJournal(): Record<string, unknown> {
  const ls = getStorage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(JOURNAL_KEY);
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeJournalEntry(note: WordNote): void {
  const ls = getStorage();
  if (!ls) return;
  try {
    const journal = readJournal();
    journal[note.id] = note;
    ls.setItem(JOURNAL_KEY, JSON.stringify(journal));
  } catch {
    /* cuota o almacenamiento bloqueado: sigue en memoria */
  }
}

function removeJournalEntry(id: string): void {
  const ls = getStorage();
  if (!ls) return;
  try {
    const journal = readJournal();
    if (!(id in journal)) return;
    delete journal[id];
    if (Object.keys(journal).length === 0) ls.removeItem(JOURNAL_KEY);
    else ls.setItem(JOURNAL_KEY, JSON.stringify(journal));
  } catch {
    /* sin almacenamiento */
  }
}

/* ---------- Carga ---------- */

/** Carga las notas de palabra (memoria → IndexedDB + diario) una sola vez. */
export function ensureWordNotesLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const stored = await storeGetAll<WordNote>(STORE_WORD_NOTES);
      for (const raw of stored) {
        const note = normalizeWordNote(raw);
        if (note) cache.set(note.id, note);
      }
      const journal = readJournal();
      for (const raw of Object.values(journal)) {
        const note = normalizeWordNote(raw);
        if (!note) continue;
        const existing = cache.get(note.id);
        if (!existing || note.updatedAt >= existing.updatedAt) {
          cache.set(note.id, note);
          void storePut(STORE_WORD_NOTES, note).then((ok) => {
            if (ok) removeJournalEntry(note.id);
          });
        }
      }
    } catch {
      // Sin IndexedDB ni localStorage: las notas de palabra siguen en memoria.
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isWordNotesLoaded(): boolean {
  return loaded;
}

/** Vuelve a leer las notas de palabra desde el almacén (recarga / pruebas). */
export async function reloadWordNotes(): Promise<void> {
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
  await ensureWordNotesLoaded();
}

/* ---------- Lecturas síncronas ---------- */

export function getWordNote(id: string): WordNote | undefined {
  return cache.get(id);
}

export function listWordNotes(): WordNote[] {
  return [...cache.values()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.start - b.start));
}

function matchesLocation(note: WordNote, versionId: string, bookFile: string, chapter: number, verse: number): boolean {
  return (
    note.versionId === versionId &&
    note.bookFile === bookFile &&
    note.chapter === chapter &&
    note.verse === verse
  );
}

function listForLocation(versionId: string, bookFile: string, chapter: number, verse: number): WordNote[] {
  if (!versionId || !bookFile || !chapter || !verse) return [];
  return [...cache.values()]
    .filter((n) => matchesLocation(n, versionId, bookFile, chapter, verse))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Notas de palabra de un versículo (identificado por su id de segmento) en una versión. */
export function loadWordNotesFor(versionId: string, segmentId: string): WordNote[] {
  const loc = parseSegmentLocation(segmentId, versionId);
  const vid = versionId || loc.versionId;
  return listForLocation(vid, loc.bookFile, loc.chapter, loc.verse);
}

/** Notas de palabra de un versículo por libro/capítulo/versículo (opcionalmente por versión). */
export function wordNotesForVerse(bookFile: string, chapter: number, verse: number, versionId?: string | null): WordNote[] {
  if (versionId) return listForLocation(versionId, bookFile, chapter, verse);
  return [...cache.values()]
    .filter((n) => n.bookFile === bookFile && n.chapter === chapter && n.verse === verse)
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Nota existente que toca el rango [start, end) en un versículo/versión. */
export function findWordNoteForRange(
  versionId: string,
  segmentId: string,
  start: number,
  end: number
): WordNote | undefined {
  return findWordNoteInRange(loadWordNotesFor(versionId, segmentId), start, end);
}

/** Notas de palabra cuya referencia coincide con la de una nota del vault. */
export function wordNotesForRef(ref: string | undefined): WordNote[] {
  const target = ref ? parseRefTarget(ref) : null;
  if (!target) return [];
  return listWordNotes().filter(
    (n) =>
      n.bookFile === target.book.file &&
      n.chapter === target.chapter &&
      (target.verse === undefined || n.verse === target.verse)
  );
}

/** Notas de palabra que enlazan a una nota del vault por título/id o por su referencia. */
export function wordNotesBacklinkingNote(note: { id: string; title: string; bodyMd: string; ref?: string }): WordNote[] {
  const titleKey = normalizeName(displayTitle(note));
  const target = note.ref ? parseRefTarget(note.ref) : null;
  return listWordNotes().filter((wn) => {
    if (
      target &&
      wn.bookFile === target.book.file &&
      wn.chapter === target.chapter &&
      (target.verse === undefined || wn.verse === target.verse)
    ) {
      return true;
    }
    if (!titleKey) return false;
    return parseLinks(wn.body).some(
      (link) => link.type === "note" && (link.key === note.id || normalizeName(link.key) === titleKey)
    );
  });
}

/* ---------- Escrituras ---------- */

/**
 * Crea o actualiza una nota de palabra. Si no se pasa id y ya existe una nota
 * en el mismo rango, la reutiliza (evita duplicados por autosave/cierre).
 * Un cuerpo vacío elimina la nota existente y devuelve null.
 */
export async function saveWordNote(input: WordNoteInput): Promise<WordNote | null> {
  await ensureWordNotesLoaded();
  const loc = parseSegmentLocation(input.segmentId || "", input.versionId || "");
  const versionId = String(input.versionId || loc.versionId || "").trim();
  if (!versionId) return null;
  const bookFile = input.bookFile !== undefined ? String(input.bookFile) : loc.bookFile;
  const chapter = input.chapter !== undefined ? Math.floor(Number(input.chapter)) : loc.chapter;
  const verse = input.verse !== undefined ? Math.floor(Number(input.verse)) : loc.verse;
  const start = Math.max(0, Math.floor(Number(input.start)));
  const end = Math.floor(Number(input.end));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const body = String(input.body ?? "").replace(/\r\n?/g, "\n");

  let existing = input.id ? cache.get(input.id) : undefined;
  if (!existing && !input.id) {
    const candidates = listForLocation(
      versionId,
      bookFile,
      Number.isFinite(chapter) ? chapter : 0,
      Number.isFinite(verse) ? verse : 0
    );
    existing = findWordNoteInRange(candidates, start, end);
  }

  if (!body.trim()) {
    if (existing) {
      const ok = await deleteWordNote(existing.id);
      if (!ok) throw new Error("No se pudo eliminar la nota de palabra.");
    }
    return null;
  }

  const now = nowIso();
  const note = normalizeWordNote({
    id: input.id || existing?.id || newWordNoteId(),
    scope: "word",
    versionId,
    bookFile,
    chapter: Number.isFinite(chapter) ? chapter : 0,
    verse: Number.isFinite(verse) ? verse : 0,
    start,
    end,
    text: input.text !== undefined ? String(input.text) : existing?.text ?? "",
    body,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  });
  if (!note) return null;
  cache.set(note.id, note);
  writeJournalEntry(note);
  const ok = await storePut(STORE_WORD_NOTES, note);
  if (!ok) throw new Error("No se pudo guardar la nota de palabra.");
  removeJournalEntry(note.id);
  return note;
}

/** Reintenta persistir en IndexedDB la nota en caché (conserva el diario hasta confirmar). */
export async function retryWordNoteSave(id: string): Promise<boolean> {
  const note = cache.get(id);
  if (!note) return false;
  writeJournalEntry(note);
  const ok = await storePut(STORE_WORD_NOTES, note);
  if (ok) removeJournalEntry(note.id);
  return ok;
}

/** Elimina una nota de palabra. Devuelve true solo si IndexedDB confirmó el borrado. */
export async function deleteWordNote(id: string): Promise<boolean> {
  if (!id) return true;
  await ensureWordNotesLoaded();
  const ok = await storeDelete(STORE_WORD_NOTES, id);
  if (!ok) return false;
  cache.delete(id);
  removeJournalEntry(id);
  return true;
}

/* ---------- Búsqueda global ---------- */

export interface WordNoteSearchOptions {
  versionId?: string | null;
  limit?: number;
}

export interface WordNoteSearchResult {
  results: WordNote[];
  total: number;
}

function versionCode(versionId: string): string {
  return (resolveVersion(versionId)?.code || versionId || "").toUpperCase();
}

function refsOverlap(a: ParsedRef, b: ParsedRef): boolean {
  if (a.book.file !== b.book.file || a.chapter !== b.chapter) return false;
  if (a.verse === undefined || b.verse === undefined) return true;
  return a.verse === b.verse;
}

function noteMatchesFilters(note: WordNote, filters: VaultSearchFilters): boolean {
  const ref = formatWordNoteRef(note);
  const noteRef = ref ? parseRefTarget(ref) : null;
  const links = parseLinks(note.body);
  const linkRefs = links
    .filter((l) => l.type === "ref")
    .map((l) => parseRefTarget(l.key))
    .filter((r): r is ParsedRef => r !== null);
  for (const tag of filters.tags) {
    if (!extractTags(note.body).includes(tag)) return false;
  }
  for (const refFilter of filters.refs) {
    const wanted = parseRefTarget(refFilter);
    if (!wanted) {
      if (!normalizeQuery(`${note.text} ${note.body}`).includes(normalizeQuery(refFilter))) return false;
      continue;
    }
    const exact = Boolean(noteRef && refsOverlap(noteRef, wanted));
    const linked = linkRefs.some((r) => refsOverlap(r, wanted));
    if (!exact && !linked) return false;
  }
  for (const code of filters.strongs) {
    if (!links.some((l) => l.type === "strong" && l.key.toUpperCase() === code)) return false;
  }
  for (const version of filters.versions) {
    const matchesVersion = versionCode(note.versionId) === version.toUpperCase();
    const linked = links.some((l) => l.type === "version" && l.key.toUpperCase() === version.toUpperCase());
    if (!matchesVersion && !linked) return false;
  }
  if (filters.terms.length > 0) {
    const haystack = normalizeQuery(`${note.text} ${ref} ${note.body}`);
    for (const term of filters.terms) {
      if (!haystack.includes(term)) return false;
    }
  }
  return true;
}

/**
 * Busca notas de palabra por texto de la palabra, cuerpo o referencia
 * (acepta los mismos filtros que Notas: tag:, ref:, strong:, version: y texto libre).
 */
export function searchWordNotes(query: string, opts: WordNoteSearchOptions = {}): WordNoteSearchResult {
  const limit = opts.limit ?? 200;
  let base = listWordNotes();
  if (opts.versionId) {
    const wanted = versionCode(opts.versionId);
    base = base.filter((n) => versionCode(n.versionId) === wanted);
  }
  const q = normalizeQuery(query);
  if (!q) return { results: base.slice(0, limit), total: base.length };
  const { filters } = parseVaultSearch(query);
  const matched = base.filter((note) => noteMatchesFilters(note, filters));
  return { results: matched.slice(0, limit), total: matched.length };
}
