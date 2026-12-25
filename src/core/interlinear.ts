/**
 * Interlineal (palabras hebreas/griegas) y léxico Strong.
 *
 * Datos estáticos generados por utils/build-interlinear-data.mjs:
 *   public/data/interlinear/index.json
 *   public/data/interlinear/{bookFile}/{chapter}.json
 *   public/data/strongs/lexicon.json
 *
 * Todo se carga bajo demanda y se guarda en caché de memoria.
 * Origen: GabeBrPierce/bible-interlinear (STEPBible TAHOT/TAGNT y léxico TBESH/TBESG, CC BY 4.0).
 */

const INTERLINEAR_BASE = "/data/interlinear";
const LEXICON_URL = "/data/strongs/lexicon.json";

export const INTERLINEAR_TIMEOUT_MS = 10000;
export const LEXICON_TIMEOUT_MS = 20000;

export interface WordToken {
  original: string;
  translit: string;
  strongs: string;
  morph: string;
  gloss: string;
}

export interface InterlinearVerse {
  verse: number;
  ref: string;
  words: WordToken[];
}

export interface LexiconEntry {
  strongs: string;
  lemma: string;
  translit: string;
  gloss?: string;
  definition: string;
  morph?: string;
  testament?: string;
  source?: string;
  bdb?: string;
  abbottSmith?: string;
}

export interface NormalizedStrongs {
  /** Cadena original tal como viene en el token (p. ej. "H9002/{H7225G}"). */
  original: string;
  /** Todos los códigos Strong encontrados, en orden. */
  codes: string[];
  /** Código principal para consultar el léxico (primer código no gramatical). */
  main: string;
}

export interface InterlinearIndexBook {
  book: string;
  usfm: string;
  chapters: number;
  verses: number;
  words: number;
}

export interface InterlinearIndex {
  source?: string;
  books: InterlinearIndexBook[];
  coverage: { books: number; chapters: number; verses: number; words: number };
}

interface RawLexiconEntry {
  lemma?: string;
  translit?: string;
  gloss?: string;
  definition?: string;
  morph?: string;
  testament?: string;
  source?: string;
}

/* ---------- Cachés ---------- */

const chapterCache = new Map<string, InterlinearVerse[]>();
const chapterInflight = new Map<string, Promise<InterlinearVerse[]>>();
let indexCache: InterlinearIndex | null = null;
let indexInflight: Promise<InterlinearIndex> | null = null;
let lexiconCache: Record<string, RawLexiconEntry> | null = null;
let lexiconInflight: Promise<Record<string, RawLexiconEntry>> | null = null;

/* ---------- Strong: normalización y candidatos ---------- */

/** Códigos gramaticales de STEPBible (prefijos/partículas H9001+, G9000+): no tienen definición propia. */
function isGrammaticalMarker(code: string): boolean {
  return /^[HG]9\d{3}/.test(code);
}

/**
 * Normaliza el campo `strongs` de un token, que puede ser compuesto:
 *   "H9002/{H7225G}" → codes ["H9002","H7225G"], main "H7225G"
 *   "{H0776G}\\H9016" → codes ["H0776G","H9016"], main "H0776G"
 *   "G3779" → codes ["G3779"], main "G3779"
 */
export function normalizeStrongs(raw: string): NormalizedStrongs {
  const original = String(raw ?? "").trim();
  const codes = (original.toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  const main = codes.find((c) => !isGrammaticalMarker(c)) ?? codes[0] ?? "";
  return { original, codes, main };
}

/**
 * Candidatos de búsqueda en lexicon.json para un código Strong.
 * Acepta formas con o sin ceros a la izquierda, con o sin sufijo de desambiguación
 * (H7225, H07225, H7225G, G26, G0026, G0026G…).
 */
export function strongCandidates(code: string): string[] {
  const m = String(code ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return [String(code ?? "").toUpperCase()];
  const [, lang, digits, suffix] = m;
  const n = parseInt(digits, 10);
  const pad = (width: number) => String(n).padStart(width, "0");
  const out = new Set<string>();
  const add = (s: string) => out.add(s);

  add(`${lang}${pad(5)}${suffix}`);
  add(`${lang}${digits}${suffix}`);
  add(`${lang}${pad(4)}${suffix}`);
  add(`${lang}${digits}`);
  add(`${lang}${pad(4)}`);
  add(`${lang}${pad(5)}`);
  if (!suffix) {
    for (const s of ["G", "A", "H", "B"]) {
      add(`${lang}${pad(4)}${s}`);
      add(`${lang}${digits}${s}`);
    }
  }
  return [...out];
}

/**
 * Valida y limpia una búsqueda manual de Strong ("g26" → "G26", "h 7225" → "H7225").
 * Devuelve null si el formato no es válido.
 */
export function normalizeStrongQuery(input: string): string | null {
  const q = String(input ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const m = q.match(/^([HG])(\d{1,5})([A-Z]?)$/);
  if (!m) return null;
  const num = m[2].replace(/^0+/, "") || "0";
  return `${m[1]}${num}${m[3] ?? ""}`;
}

/* ---------- Fetch con timeout ---------- */

async function fetchWithTimeout(url: string, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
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

/* ---------- Índice de cobertura ---------- */

/** Carga perezosa del índice de cobertura (libros/capítulos con interlineal). */
export async function loadInterlinearIndex(signal?: AbortSignal): Promise<InterlinearIndex> {
  if (indexCache) return indexCache;
  if (!indexInflight) {
    indexInflight = (async () => {
      const res = await fetchWithTimeout(`${INTERLINEAR_BASE}/index.json`, INTERLINEAR_TIMEOUT_MS, signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} cargando índice de interlineal`);
      const data = (await res.json()) as InterlinearIndex;
      if (!data || !Array.isArray(data.books)) throw new Error("Índice de interlineal no válido");
      indexCache = data;
      return data;
    })().finally(() => {
      indexInflight = null;
    });
  }
  return indexInflight;
}

/* ---------- Interlineal por capítulo / versículo ---------- */

/**
 * Carga el interlineal de un capítulo completo (array de versículos).
 * Devuelve [] si el capítulo no tiene datos (404). Los errores de red se propagan.
 */
export async function loadInterlinearChapter(
  bookFile: string,
  chapter: number,
  signal?: AbortSignal
): Promise<InterlinearVerse[]> {
  const key = `${bookFile}/${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const inflight = chapterInflight.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<InterlinearVerse[]> => {
    const res = await fetchWithTimeout(
      `${INTERLINEAR_BASE}/${encodeURIComponent(bookFile)}/${chapter}.json`,
      INTERLINEAR_TIMEOUT_MS,
      signal
    );
    if (res.status === 404) {
      chapterCache.set(key, []);
      return [];
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando interlineal`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("Formato de interlineal no válido");
    const verses = data as InterlinearVerse[];
    chapterCache.set(key, verses);
    return verses;
  })().finally(() => {
    chapterInflight.delete(key);
  });

  chapterInflight.set(key, promise);
  return promise;
}

/** Busca un versículo por número dentro del array de un capítulo. */
export function findInterlinearVerse(verses: InterlinearVerse[], verseNumber: number): InterlinearVerse | null {
  if (!Array.isArray(verses)) return null;
  return verses.find((v) => Number(v.verse) === Number(verseNumber)) ?? null;
}

/** Carga el interlineal de un versículo concreto. Devuelve null si no hay datos. */
export async function loadInterlinearVerse(
  bookFile: string,
  chapter: number,
  verse: number,
  signal?: AbortSignal
): Promise<InterlinearVerse | null> {
  const verses = await loadInterlinearChapter(bookFile, chapter, signal);
  return findInterlinearVerse(verses, verse);
}

/* ---------- Léxico Strong ---------- */

function toEntry(key: string, raw: RawLexiconEntry): LexiconEntry {
  const entry: LexiconEntry = {
    strongs: key,
    lemma: raw.lemma ?? "",
    translit: raw.translit ?? "",
    gloss: raw.gloss ?? "",
    definition: raw.definition ?? "",
  };
  if (raw.morph) entry.morph = raw.morph;
  if (raw.testament) entry.testament = raw.testament;
  if (raw.source) {
    entry.source = raw.source;
    if (raw.source === "BDB") entry.bdb = entry.definition;
  } else if (key.startsWith("G")) {
    // Las entradas griegas del léxico provienen de Abbott-Smith (TBESG).
    entry.abbottSmith = entry.definition;
  }
  return entry;
}

async function ensureLexicon(signal?: AbortSignal): Promise<Record<string, RawLexiconEntry>> {
  if (lexiconCache) return lexiconCache;
  if (!lexiconInflight) {
    lexiconInflight = (async () => {
      const res = await fetchWithTimeout(LEXICON_URL, LEXICON_TIMEOUT_MS, signal);
      if (!res.ok) throw new Error(`HTTP ${res.status} cargando léxico`);
      const data = await res.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("Formato de léxico no válido");
      }
      lexiconCache = data as Record<string, RawLexiconEntry>;
      return lexiconCache;
    })().finally(() => {
      lexiconInflight = null;
    });
  }
  return lexiconInflight;
}

/** Carga perezosa del léxico completo (una sola vez, con caché en memoria). */
export async function loadLexicon(signal?: AbortSignal): Promise<void> {
  await ensureLexicon(signal);
}

/** Indica si el léxico ya está en memoria. */
export function isLexiconLoaded(): boolean {
  return lexiconCache !== null;
}

/**
 * Consulta síncrona en el léxico ya cargado. Acepta códigos simples o compuestos.
 * Devuelve null si el léxico no está cargado o no hay entrada.
 */
export function getLexiconEntry(strong: string): LexiconEntry | null {
  if (!lexiconCache) return null;
  const norm = normalizeStrongs(strong);
  const candidates = strongCandidates(norm.main || strong);
  for (const key of candidates) {
    const raw = lexiconCache[key];
    if (raw) return toEntry(key, raw);
  }
  return null;
}

/** Carga el léxico si hace falta y devuelve la entrada del código Strong (o null). */
export async function lookupStrong(strong: string, signal?: AbortSignal): Promise<LexiconEntry | null> {
  await ensureLexicon(signal);
  return getLexiconEntry(strong);
}
