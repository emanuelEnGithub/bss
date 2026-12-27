/**
 * Triggers del editor Markdown (textarea): @, @@ y π.
 *
 *   @@ → versiones de la Biblia: inserta [[@RV1909]] (se evalúa antes que @).
 *   @  → referencias: inserta [[Gn 1:1]] o [[Gn 1]].
 *   π  → léxico Strong en español (código, lema o glosa): inserta [[π:H0430G]].
 *
 * La detección se hace desde selectionStart/value (sin contenteditable).
 */
import { idbGet, idbSet } from "../cache/idb.ts";
import { canonicalStrongCode } from "../interlinear.ts";
import { loadRV1909Chapter, loadRV1909Index } from "../rv1909Loader.ts";
import { normalizeQuery } from "../search/text.ts";
import { BOOKS, VERSIONS, matchBooks, normalizeName, type BookDef } from "./refs.ts";

export type TriggerKind = "ref" | "version" | "strong";

export interface TriggerMatch {
  kind: TriggerKind;
  /** Índice donde empieza el token del trigger (incluye @, @@ o π). */
  start: number;
  /** Índice final del token (posición del cursor al detectar). */
  end: number;
  /** Texto escrito después del trigger. */
  query: string;
}

export interface TriggerSuggestion {
  id: string;
  label: string;
  detail: string;
  /** Texto que reemplaza al trigger (p. ej. "[[Gn 1:1]]"). */
  insertion: string;
}

/** Carácter que cierra un trigger (inicio de palabra válido antes de @, @@ o π). */
const TRIGGER_BOUNDARY = /[\s(,.;!?¡¿"'[\]{}]/;
/** Caracteres que puede tener una consulta de trigger ("Gn 1:1", "H0430G", "ágape"…). */
const TRIGGER_QUERY_CHAR = /[\p{L}\p{N}@ :._/\-]/u;
const TRIGGER_SCAN_LIMIT = 48;

/**
 * Forma válida de una consulta de referencia mientras se escribe:
 * libro (con número opcional), o libro + capítulo(:versículo). Si el usuario
 * escribe texto tras una referencia completa ("@Gn 1:1 hola"), el trigger se cierra.
 */
function isRefQuery(query: string): boolean {
  const q = query.trim();
  if (!q) return true;
  return (
    /^(?:[1-3]\s*)?\p{L}+\.?$/u.test(q) ||
    /^(?:[1-3]\s*)?\p{L}+\.?\s+\d{1,3}(?::\d{0,3})?$/u.test(q)
  );
}

/**
 * Detecta un trigger activo justo antes del cursor.
 * Devuelve null si no hay trigger o si el cursor está dentro de un wikilink [[…]].
 */
export function detectTrigger(value: string, cursor: number): TriggerMatch | null {
  const text = String(value ?? "");
  const pos = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, pos);
  // Dentro de un wikilink ya abierto: no volver a disparar.
  if (before.lastIndexOf("[[") > before.lastIndexOf("]]")) return null;

  // Recorre hacia atrás la consulta (puede tener espacios: "Gn 1:1") hasta el trigger.
  let scanStart = pos;
  while (
    scanStart > 0 &&
    pos - scanStart < TRIGGER_SCAN_LIMIT &&
    TRIGGER_QUERY_CHAR.test(before[scanStart - 1])
  ) {
    scanStart--;
  }
  const win = before.slice(scanStart);
  const at = Math.max(win.lastIndexOf("@"), win.lastIndexOf("π"));
  if (at < 0) return null;
  let start = scanStart + at;
  // "@@" se evalúa como versión antes que "@".
  if (before[start] === "@" && start > 0 && before[start - 1] === "@") start -= 1;
  if (start > 0 && !TRIGGER_BOUNDARY.test(before[start - 1])) return null;

  const token = before.slice(start);
  if (!token) return null;
  if (token.startsWith("@@")) {
    return { kind: "version", start, end: pos, query: token.slice(2).replace(/^@+/, "") };
  }
  if (token.startsWith("@")) {
    const query = token.slice(1);
    if (!isRefQuery(query)) return null;
    return { kind: "ref", start, end: pos, query };
  }
  if (token.startsWith("π")) {
    return { kind: "strong", start, end: pos, query: token.slice(1).replace(/^:\s*/, "") };
  }
  return null;
}

/** Sustituye el token del trigger por la inserción elegida y devuelve el nuevo cursor. */
export function applyTrigger(
  value: string,
  match: TriggerMatch,
  insertion: string
): { value: string; cursor: number } {
  const text = String(value ?? "");
  const start = Math.max(0, Math.min(match.start, text.length));
  const end = Math.max(start, Math.min(match.end, text.length));
  const before = text.slice(0, start);
  const after = text.slice(end);
  return { value: before + insertion + after, cursor: before.length + insertion.length };
}

/* ---------- Referencias (@) ---------- */

function truncate(text: string, max = 84): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

let bookIndexFallback: Map<string, number[]> | null = null;

async function bookFirstChapter(book: BookDef): Promise<number> {
  try {
    const index = await loadRV1909Index();
    const entry = index.find((b) => b.file === book.file);
    if (entry && entry.chapters.length > 0) {
      bookIndexFallback = bookIndexFallback || new Map();
      bookIndexFallback.set(book.file, entry.chapters);
      return entry.chapters[0];
    }
  } catch {}
  return 1;
}

async function bookHasChapter(book: BookDef, chapter: number): Promise<boolean> {
  if (!bookIndexFallback || !bookIndexFallback.has(book.file)) {
    try {
      const index = await loadRV1909Index();
      bookIndexFallback = bookIndexFallback || new Map();
      for (const entry of index) bookIndexFallback.set(entry.file, entry.chapters);
    } catch {}
  }
  const chapters = bookIndexFallback?.get(book.file);
  if (!chapters) return true; // sin índice (p. ej. pruebas): no bloquear
  return chapters.includes(chapter);
}

function chapterSuggestion(book: BookDef, chapter: number, detail?: string): TriggerSuggestion {
  const label = `${book.abbr} ${chapter}`;
  return {
    id: `ref:${book.file}:${chapter}`,
    label,
    detail: detail || `${book.name} ${chapter} · capítulo completo`,
    insertion: `[[${label}]]`,
  };
}

async function bookSuggestions(books: BookDef[], signal?: AbortSignal): Promise<TriggerSuggestion[]> {
  const out: TriggerSuggestion[] = [];
  for (const book of books.slice(0, 8)) {
    if (signal?.aborted) break;
    const first = await bookFirstChapter(book);
    out.push(chapterSuggestion(book, first, `${book.name} · capítulo ${first}`));
  }
  return out;
}

/**
 * Sugerencias para @: libros, capítulo completo o versículos (con su texto).
 * Acepta "Gn", "Gn 1", "Gn 1:1", "Gén", "1 Co 13:4"…
 */
export async function suggestRefs(query: string, signal?: AbortSignal): Promise<TriggerSuggestion[]> {
  const raw = String(query ?? "").trim();
  const norm = normalizeName(raw);
  if (!norm) return bookSuggestions(BOOKS, signal);

  const m = norm.match(/^((?:[1-3]\s*)?[a-z]+)\.?\s*(\d{1,3})?(?::(\d{1,3}))?$/);
  if (!m) return bookSuggestions(matchBooks(norm), signal);

  const book = matchBooks(m[1]).find((b) => {
    const keys = [b.name, b.abbr, ...b.aliases].map((a) => normalizeName(a).replace(/\s+/g, ""));
    return keys.includes(normalizeName(m[1]).replace(/\s+/g, ""));
  });
  if (!book) return bookSuggestions(matchBooks(norm.split(/\s+/)[0] || norm), signal);

  const chapterStr = m[2];
  if (chapterStr === undefined) {
    const first = await bookFirstChapter(book);
    return [chapterSuggestion(book, first, `${book.name} · abre el capítulo ${first}`)];
  }
  const chapter = parseInt(chapterStr, 10);
  if (chapter < 1 || !(await bookHasChapter(book, chapter))) return [];

  const verseStr = m[3];
  if (verseStr === undefined) {
    const out: TriggerSuggestion[] = [chapterSuggestion(book, chapter)];
    try {
      const segments = await loadRV1909Chapter(book.file, chapter);
      for (const seg of segments.slice(0, 7)) {
        out.push({
          id: `ref:${book.file}:${chapter}:${seg.number}`,
          label: `${book.abbr} ${chapter}:${seg.number}`,
          detail: truncate(seg.text),
          insertion: `[[${book.abbr} ${chapter}:${seg.number}]]`,
        });
      }
    } catch {}
    return signal?.aborted ? [] : out;
  }

  const verseNum = parseInt(verseStr, 10);
  if (verseNum < 1) return [];
  try {
    const segments = await loadRV1909Chapter(book.file, chapter);
    const matches = segments
      .filter((seg) => String(seg.number).startsWith(verseStr))
      .sort((a, b) => Number(b.number === verseNum) - Number(a.number === verseNum) || a.number - b.number)
      .slice(0, 8);
    return matches.map((seg) => ({
      id: `ref:${book.file}:${chapter}:${seg.number}`,
      label: `${book.abbr} ${chapter}:${seg.number}`,
      detail: truncate(seg.text),
      insertion: `[[${book.abbr} ${chapter}:${seg.number}]]`,
    }));
  } catch {
    return [];
  }
}

/* ---------- Versiones (@@) ---------- */

/** Sugerencias para @@: versiones conocidas (RV1909 disponible; BES se lista sin texto instalado). */
export function suggestVersions(query: string): TriggerSuggestion[] {
  const q = normalizeName(String(query ?? "").replace(/^@+/, ""));
  const list = VERSIONS.filter((v) => {
    if (!q) return true;
    return normalizeName(v.code).startsWith(q) || normalizeName(v.name).includes(q);
  });
  return list.map((v) => ({
    id: `version:${v.code}`,
    label: `@${v.code}`,
    detail: v.available ? `${v.name} · disponible` : `${v.name} · sin texto instalado`,
    insertion: `[[@${v.code}]]`,
  }));
}

/* ---------- Strong (π) ---------- */

export type StrongIndexRow = [code: string, lemma: string, translit: string, gloss: string];

export interface RankedStrong {
  code: string;
  lemma: string;
  translit: string;
  gloss: string;
  score: number;
}

const STRONG_INDEX_URL = "/data/strongs/es/vault-search.json";
const STRONG_INDEX_CACHE_KEY = "vault:strong-search";
let strongIndexPromise: Promise<StrongIndexRow[] | null> | null = null;

async function loadStrongIndex(): Promise<StrongIndexRow[] | null> {
  if (!strongIndexPromise) {
    strongIndexPromise = (async () => {
      try {
        const stored = await idbGet<{ entries?: StrongIndexRow[] }>(STRONG_INDEX_CACHE_KEY);
        if (stored && Array.isArray(stored.entries) && stored.entries.length > 0) return stored.entries;
      } catch {}
      const resp = await fetch(STRONG_INDEX_URL);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const entries: StrongIndexRow[] = Array.isArray(data?.entries) ? data.entries : [];
      if (entries.length === 0) throw new Error("índice Strong vacío");
      try {
        void idbSet(STRONG_INDEX_CACHE_KEY, { entries });
      } catch {}
      return entries;
    })().catch(() => {
      strongIndexPromise = null;
      return null;
    });
  }
  return strongIndexPromise;
}

/** Ordena el índice Strong en español por código, lema o glosa para una consulta. */
export function rankStrong(entries: StrongIndexRow[], query: string, limit = 8): RankedStrong[] {
  const raw = String(query ?? "").trim().replace(/^π\s*:?\s*/, "");
  const ranked: RankedStrong[] = [];
  const toResult = (row: StrongIndexRow, score: number): RankedStrong => ({
    code: row[0],
    lemma: row[1] || "",
    translit: row[2] || "",
    gloss: row[3] || "",
    score,
  });

  if (!raw) {
    for (const row of entries.slice(0, limit)) ranked.push(toResult(row, 1));
    return ranked;
  }

  const compact = normalizeQuery(raw).replace(/\s+/g, "");
  const isCodeish = /^[hg]?[0-9]/.test(compact) || /^[hg]$/.test(compact);

  if (isCodeish) {
    const up = compact.toUpperCase();
    const digitsOnly = /^\d/.test(compact);
    // Código completo tipo H0430G, H430G o G2980 (4-5 dígitos + sufijo opcional).
    const complete = /^[HG]\d{4,5}[A-Z]?$/.test(up) || /^[HG]\d{3}[A-Z]$/.test(up);
    const exactUp = complete ? canonicalStrongCode(up) : up;
    const baseUp = complete ? exactUp.replace(/[A-Z]$/, "") : "";
    const partialNum = /^[HG]/.test(up) ? up.slice(1).replace(/[A-Z]$/, "").replace(/^0+(?=\d)/, "") : "";
    for (const row of entries) {
      const code = row[0].toUpperCase();
      const codeBase = code.replace(/[A-Z]$/, "");
      let score = 0;
      if (complete) {
        if (code === exactUp) score = 100;
        // El léxico ES suele usar el código base (H0430) aunque el token sea H0430G.
        else if (baseUp && codeBase === baseUp) score = 90;
        else if (code.startsWith(exactUp)) score = 70;
      } else if (code.startsWith(up)) {
        score = 70;
      } else if (digitsOnly) {
        const num = code.replace(/^[HG]0*/, "");
        if (num.startsWith(compact.replace(/^0+/, ""))) score = 40;
      } else if (partialNum) {
        const num = code.replace(/^[HG]0*/, "");
        if (num.startsWith(partialNum)) score = 50;
      }
      if (score > 0) ranked.push(toResult(row, score));
    }
  } else {
    const q = normalizeQuery(raw);
    for (const row of entries) {
      const lemma = normalizeQuery(row[1]);
      const gloss = normalizeQuery(row[3]);
      const translit = normalizeQuery(row[2]);
      let score = 0;
      if (lemma === q) score = 95;
      else if (lemma.startsWith(q)) score = 85;
      else if (lemma.split(/\s+/).some((w) => w.startsWith(q))) score = 70;
      else if (lemma.includes(q)) score = 55;
      if (gloss === q) score = Math.max(score, 90);
      else if (gloss.startsWith(q)) score = Math.max(score, 75);
      else if (gloss.split(/\s+/).some((w) => w.startsWith(q))) score = Math.max(score, 65);
      else if (gloss.includes(q)) score = Math.max(score, 45);
      if (translit && translit.startsWith(q)) score = Math.max(score, 50);
      if (score > 0) ranked.push(toResult(row, score));
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
  return ranked.slice(0, limit);
}

/** Sugerencias para π: busca en el léxico Strong en español por código, lema o glosa. */
export async function suggestStrong(query: string): Promise<TriggerSuggestion[]> {
  const entries = await loadStrongIndex();
  if (!entries) return [];
  const raw = String(query ?? "").trim().replace(/^π\s*:?\s*/, "").replace(/\s+/g, "");
  // Si el usuario escribió un código completo (H0430G), se inserta tal cual aunque
  // el léxico ES solo tenga la entrada base (H0430).
  const typedCode = /^[HG](\d{4,5}[A-Z]?|\d{3}[A-Z])$/i.test(raw) ? canonicalStrongCode(raw) : "";
  const typedBase = typedCode.replace(/[A-Z]$/, "");
  return rankStrong(entries, query).map((r) => {
    const codeBase = r.code.replace(/[A-Z]$/, "");
    const insertCode = typedCode && (r.code === typedCode || codeBase === typedBase) ? typedCode : r.code;
    return {
      id: `strong:${r.code}`,
      label: `${r.code} · ${r.lemma || "—"}`,
      detail: r.gloss || r.translit || "—",
      insertion: `[[π:${insertCode}]]`,
    };
  });
}

/** Obtiene las sugerencias del trigger activo. */
export async function suggestForTrigger(match: TriggerMatch, signal?: AbortSignal): Promise<TriggerSuggestion[]> {
  if (match.kind === "version") return suggestVersions(match.query);
  if (match.kind === "ref") return suggestRefs(match.query, signal);
  return suggestStrong(match.query);
}
