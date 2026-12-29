/**
 * Notas de palabra (marcador): modelo puro.
 * Una WordNote vincula un rango [start, end) del texto de un versículo en una
 * versión concreta con el cuerpo de una nota. El rango se pinta con subrayado
 * (no con color pastel) y al tocarlo se abre la tarjeta flotante.
 */
import { bookByFile, resolveVersion } from "./vault/refs.ts";
import { extractTags, noteToMarkdown } from "./vault/markdown.ts";

export interface WordNote {
  id: string;
  scope: "word";
  versionId: string;
  bookFile: string;
  chapter: number;
  verse: number;
  start: number;
  end: number;
  text: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface WordNoteInput {
  id?: string;
  versionId: string;
  segmentId?: string;
  bookFile?: string;
  chapter?: number;
  verse?: number;
  start: number;
  end: number;
  text?: string;
  body: string;
}

export interface WordNoteLocation {
  versionId: string;
  bookFile: string;
  chapter: number;
  verse: number;
  ref: string;
}

export interface WordNoteDraft extends WordNoteLocation {
  segmentId: string;
  start: number;
  end: number;
  text: string;
}

export interface WordNoteRange {
  id: string;
  start: number;
  end: number;
}

export interface PhraseRange {
  start: number;
  end: number;
  color: string;
}

export interface VerseTextSlice {
  text: string;
  color: string | null;
  wordNoteIds: string[];
}

let idSeq = 0;

export function newWordNoteId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) {
    try {
      return `word-${c.randomUUID()}`;
    } catch {
      /* sigue con el contador */
    }
  }
  idSeq += 1;
  return `word-${Date.now().toString(36)}-${idSeq}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function toInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.floor(n);
  }
  return null;
}

function bookName(bookFile: string): string {
  return bookByFile(bookFile)?.name || bookFile;
}

/** Ref legible ("Génesis 1:1") a partir de libro/capítulo/versículo. */
export function wordNoteRefFromParts(bookFile: string, chapter: number, verse: number): string {
  if (!bookFile || !Number.isFinite(chapter) || !Number.isFinite(verse) || chapter < 1 || verse < 1) return "";
  return `${bookName(bookFile)} ${chapter}:${verse}`;
}

/**
 * Ubicación de un versículo a partir del id de segmento:
 * - RV1909: `10001001001` (100 + libro 2 + capítulo 3 + versículo 3)
 * - versiones con prefijo: `bes-01-1-1`, `rv1865-01-1-1`, `oso1569-...`
 */
export function parseSegmentLocation(segmentId: string, versionId = ""): WordNoteLocation {
  const raw = String(segmentId ?? "").trim();
  const version = String(versionId ?? "").trim();
  const rv = raw.match(/^\d{11}$/);
  if (rv) {
    const bookFile = raw.slice(3, 5);
    const chapter = parseInt(raw.slice(5, 8), 10);
    const verse = parseInt(raw.slice(8, 11), 10);
    if (Number.isFinite(chapter) && Number.isFinite(verse) && chapter > 0 && verse > 0) {
      return {
        versionId: version,
        bookFile,
        chapter,
        verse,
        ref: wordNoteRefFromParts(bookFile, chapter, verse),
      };
    }
  }
  const versioned = raw.match(/^([a-z0-9]+)-(\d{2})-(\d+)-(\d+)$/i);
  if (versioned) {
    const bookFile = versioned[2];
    const chapter = parseInt(versioned[3], 10);
    const verse = parseInt(versioned[4], 10);
    if (Number.isFinite(chapter) && Number.isFinite(verse) && chapter > 0 && verse > 0) {
      return {
        versionId: version || versioned[1],
        bookFile,
        chapter,
        verse,
        ref: wordNoteRefFromParts(bookFile, chapter, verse),
      };
    }
  }
  return { versionId: version, bookFile: "", chapter: 0, verse: 0, ref: "" };
}

export function formatWordNoteRef(note: Pick<WordNote, "bookFile" | "chapter" | "verse">): string {
  return wordNoteRefFromParts(note.bookFile, note.chapter, note.verse);
}

export function wordNoteVersionLabel(versionId: string): string {
  return resolveVersion(versionId)?.code || versionId;
}

export function truncateWordText(text: string, max = 48): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

export function wordNoteTitle(note: Pick<WordNote, "text">): string {
  return `Palabra: «${truncateWordText(note.text, 48)}»`;
}

export function wordNoteLocationKey(loc: Pick<WordNote, "versionId" | "bookFile" | "chapter" | "verse">): string {
  return `${loc.versionId}|${loc.bookFile}|${loc.chapter}|${loc.verse}`;
}

/** Valida y normaliza una nota de palabra. Rechaza rangos inválidos y notas vacías. */
export function normalizeWordNote(raw: unknown): WordNote | null {
  if (!raw || typeof raw !== "object") return null;
  const src = raw as Partial<WordNote> & { scope?: unknown };
  if (src.scope !== undefined && src.scope !== "word") return null;
  const id = typeof src.id === "string" ? src.id.trim() : "";
  const versionId = typeof src.versionId === "string" ? src.versionId.trim() : "";
  if (!id || !versionId) return null;
  const bookFile = typeof src.bookFile === "string" ? src.bookFile.trim() : "";
  const chapter = toInt(src.chapter) ?? 0;
  const verse = toInt(src.verse) ?? 0;
  const start = toInt(src.start);
  const end = toInt(src.end);
  if (start === null || end === null || start < 0 || end <= start) return null;
  const body = typeof src.body === "string" ? src.body.replace(/\r\n?/g, "\n") : "";
  if (!body.trim()) return null;
  const text = typeof src.text === "string" ? src.text : "";
  const createdAt = typeof src.createdAt === "string" && src.createdAt ? src.createdAt : nowIso();
  const updatedAt = typeof src.updatedAt === "string" && src.updatedAt ? src.updatedAt : createdAt;
  return {
    id,
    scope: "word",
    versionId,
    bookFile,
    chapter: chapter > 0 ? chapter : 0,
    verse: verse > 0 ? verse : 0,
    start,
    end,
    text,
    body,
    createdAt,
    updatedAt,
  };
}

export function normalizeWordNotes(raw: unknown): WordNote[] {
  if (!Array.isArray(raw)) return [];
  const out: WordNote[] = [];
  for (const item of raw) {
    const note = normalizeWordNote(item);
    if (note) out.push(note);
  }
  return out;
}

function overlapAmount(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
}

/**
 * Busca una nota existente que toque el rango [start, end): primero la de rango
 * exacto y, si no, la de mayor solape.
 */
export function findWordNoteInRange(
  notes: readonly WordNote[],
  start: number,
  end: number
): WordNote | undefined {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined;
  const overlapping = notes.filter((n) => n.start < end && n.end > start);
  if (!overlapping.length) return undefined;
  const exact = overlapping.filter((n) => n.start === start && n.end === end);
  if (exact.length) {
    return exact.slice().sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0];
  }
  return overlapping.slice().sort((a, b) => {
    const diff = overlapAmount(b.start, b.end, start, end) - overlapAmount(a.start, a.end, start, end);
    if (diff) return diff;
    const dist = Math.abs(a.start - start) - Math.abs(b.start - start);
    if (dist) return dist;
    return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  })[0];
}

/** Prepara el borrador de una tarjeta nueva a partir de un rango del versículo. */
export function buildWordNoteDraft(
  segmentId: string,
  start: number,
  end: number,
  text = "",
  versionId = ""
): WordNoteDraft {
  const loc = parseSegmentLocation(segmentId, versionId);
  const s = Math.max(0, Math.floor(Number(start)));
  const e = Math.floor(Number(end));
  return {
    ...loc,
    segmentId: String(segmentId ?? ""),
    start: Number.isFinite(s) ? s : 0,
    end: Number.isFinite(e) ? e : 0,
    text: String(text ?? ""),
  };
}

/** Rangos de subrayado válidos, ordenados y sin solapes (gana el primero). */
export function normalizeWordRanges(ranges: readonly WordNoteRange[], length = Number.POSITIVE_INFINITY): WordNoteRange[] {
  const clean: WordNoteRange[] = [];
  for (const raw of ranges) {
    if (!raw || typeof raw.id !== "string" || !raw.id) continue;
    if (!Number.isFinite(raw.start) || !Number.isFinite(raw.end)) continue;
    const start = Math.max(0, Math.floor(raw.start));
    const end = Number.isFinite(length) ? Math.min(length, Math.floor(raw.end)) : Math.floor(raw.end);
    if (end <= start) continue;
    clean.push({ id: raw.id, start, end });
  }
  clean.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const out: WordNoteRange[] = [];
  let lastEnd = -1;
  for (const range of clean) {
    if (range.start < lastEnd) continue;
    out.push(range);
    lastEnd = range.end;
  }
  return out;
}

export function wordNoteRanges(notes: readonly WordNote[], length = Number.POSITIVE_INFINITY): WordNoteRange[] {
  return normalizeWordRanges(
    notes.map((n) => ({ id: n.id, start: n.start, end: n.end })),
    length
  );
}

function normalizePhraseRanges(phrases: readonly PhraseRange[], length: number): PhraseRange[] {
  const clean: PhraseRange[] = [];
  for (const raw of phrases) {
    if (!raw || typeof raw.color !== "string" || !raw.color) continue;
    if (!Number.isFinite(raw.start) || !Number.isFinite(raw.end)) continue;
    const start = Math.max(0, Math.floor(raw.start));
    const end = Math.min(length, Math.floor(raw.end));
    if (end <= start) continue;
    clean.push({ start, end, color: raw.color });
  }
  clean.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: PhraseRange[] = [];
  let lastEnd = -1;
  for (const phrase of clean) {
    if (phrase.start < lastEnd) continue;
    out.push(phrase);
    lastEnd = phrase.end;
  }
  return out;
}

/**
 * Parte el texto del versículo en tramos combinando resaltados de color
 * (`<mark>`) y rangos subrayados por notas de palabra (`<span>`), sin alterar
 * los offsets ni el texto original.
 */
export function sliceVerseText(
  text: string,
  phrases: readonly PhraseRange[],
  wordRanges: readonly WordNoteRange[]
): VerseTextSlice[] {
  const source = String(text ?? "");
  const len = source.length;
  if (!len) return [];
  const cleanPhrases = normalizePhraseRanges(phrases, len);
  const cleanWords = normalizeWordRanges(wordRanges, len);
  if (!cleanPhrases.length && !cleanWords.length) {
    return [{ text: source, color: null, wordNoteIds: [] }];
  }
  const bounds = new Set<number>([0, len]);
  for (const p of cleanPhrases) {
    bounds.add(p.start);
    bounds.add(p.end);
  }
  for (const w of cleanWords) {
    bounds.add(w.start);
    bounds.add(w.end);
  }
  const points = [...bounds].filter((b) => b >= 0 && b <= len).sort((a, b) => a - b);
  const slices: VerseTextSlice[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (b <= a) continue;
    const phrase = cleanPhrases.find((p) => p.start <= a && p.end >= b);
    const ids = cleanWords.filter((w) => w.start <= a && w.end >= b).map((w) => w.id);
    const piece: VerseTextSlice = { text: source.slice(a, b), color: phrase?.color ?? null, wordNoteIds: ids };
    const last = slices[slices.length - 1];
    if (last && last.color === piece.color && last.wordNoteIds.join("|") === piece.wordNoteIds.join("|")) {
      last.text += piece.text;
    } else {
      slices.push(piece);
    }
  }
  return slices;
}

/** Markdown exportable de una nota de palabra (frontmatter + cita + cuerpo). */
export function wordNoteExportMarkdown(note: WordNote): string {
  const ref = formatWordNoteRef(note);
  const version = wordNoteVersionLabel(note.versionId);
  const quote = ref ? `> ${note.text.trim()} — ${ref} (${version})` : `> ${note.text.trim()}`;
  const bodyMd = `${quote}\n\n${note.body.trim()}`;
  return noteToMarkdown({
    title: wordNoteTitle(note),
    bodyMd,
    ref: ref || undefined,
    tags: extractTags(note.body),
  });
}
