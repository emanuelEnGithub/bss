/**
 * Interlineal (palabras hebreas/griegas) y léxico Strong.
 *
 * Datos estáticos generados por utils/build-interlinear-data.mjs y utils/build-strong-lexicon-es.mjs:
 *   public/data/interlinear/{bookFile}/{chapter}.json
 *   public/data/strongs/es/lexicon_es.json   léxico en español (Door43 es-419 UHL/UGL y bcv-commons, CC BY-SA 4.0)
 *   public/data/strongs/es/glosses_es.json   glosas cortas en español
 *   public/data/strongs/lexicon.json         léxico en inglés (respaldo: STEPBible TBESH/TBESG, CC BY 4.0)
 *
 * Todo se carga bajo demanda y se guarda en caché de memoria.
 * Interlineal: GabeBrPierce/bible-interlinear (STEPBible TAHOT/TAGNT, CC BY 4.0).
 */

const INTERLINEAR_BASE = "/data/interlinear";
const LEXICON_ES_URL = "/data/strongs/es/lexicon_es.json";
const GLOSSES_ES_URL = "/data/strongs/es/glosses_es.json";
const LEXICON_EN_URL = "/data/strongs/lexicon.json";
const INTERLINEAR_TIMEOUT_MS = 10000;
const LEXICON_TIMEOUT_MS = 15000;

export interface WordToken {
  original: string;
  translit: string;
  strongs: string;
  gloss: string;
  /** Idioma de la glosa mostrada: "es" (por defecto) o "en" (sin glosa en español). */
  glossLang?: "es" | "en";
}

export interface InterlinearVerse {
  verse: number;
  words: WordToken[];
}

export interface LexiconEntry {
  strongs: string;
  lemma: string;
  translit: string;
  gloss?: string;
  definition: string;
  morph?: string;
  source?: string;
  /** Idioma de la definición: "es" o "en" (respaldo). */
  lang?: "es" | "en";
}

interface RawLexiconEntry {
  lemma?: string;
  translit?: string;
  gloss?: string;
  definition?: string;
  morph?: string;
  source?: string;
}

/* ---------- Cachés ---------- */

const chapterCache = new Map<string, InterlinearVerse[]>();
const chapterInflight = new Map<string, Promise<InterlinearVerse[]>>();
const lexiconCaches = new Map<string, Record<string, RawLexiconEntry>>();
const lexiconInflight = new Map<string, Promise<Record<string, RawLexiconEntry>>>();
let glossesEsCache: Record<string, string> | null = null;
let glossesEsInflight: Promise<Record<string, string>> | null = null;

/* ---------- Strong ---------- */

/** Códigos gramaticales de STEPBible (H9001+, G9000+): no tienen definición propia. */
function isGrammaticalMarker(code: string): boolean {
  return /^[HG]9\d{3}/.test(code);
}

/**
 * Devuelve el código Strong principal de un token o consulta.
 * El campo `strongs` puede ser compuesto: "H9002/{H7225G}" → "H7225G".
 */
export function normalizeStrongs(raw: string): string {
  const codes = (String(raw ?? "").toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  return codes.find((c) => !isGrammaticalMarker(c)) ?? codes[0] ?? "";
}

/**
 * Claves del léxico que pueden corresponder a un código Strong.
 * Las claves tienen 4 dígitos como mínimo y un sufijo opcional (H7225, H7225G, G0026).
 * Si el código no trae sufijo se prueban los sufijos más habituales.
 */
export function strongCandidates(code: string): string[] {
  const m = String(code ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return [];
  const base = `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}`;
  // Con sufijo se prueban también las variantes A/B de la fuente en español antes que la base.
  return m[3]
    ? [`${base}${m[3]}`, `${base}A`, `${base}B`, base]
    : [base, `${base}G`, `${base}H`, `${base}A`, `${base}B`];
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

/* ---------- Mapas JSON con caché ---------- */

async function fetchJsonMap<T>(url: string, label: string, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  const res = await fetchWithTimeout(url, timeoutMs, signal);
  if (!res.ok) throw new Error(`HTTP ${res.status} cargando ${label}`);
  const data = await res.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`Formato de ${label} no válido`);
  }
  return data as T;
}

function ensureSpanishGlosses(signal?: AbortSignal): Promise<Record<string, string>> {
  if (glossesEsCache) return Promise.resolve(glossesEsCache);
  if (!glossesEsInflight) {
    glossesEsInflight = fetchJsonMap<Record<string, string>>(GLOSSES_ES_URL, "glosas", LEXICON_TIMEOUT_MS, signal)
      .then((data) => {
        glossesEsCache = data;
        return data;
      })
      .finally(() => {
        glossesEsInflight = null;
      });
  }
  return glossesEsInflight;
}

/* ---------- Interlineal por capítulo ---------- */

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
    const [res, glosses] = await Promise.all([
      fetchWithTimeout(
        `${INTERLINEAR_BASE}/${encodeURIComponent(bookFile)}/${chapter}.json`,
        INTERLINEAR_TIMEOUT_MS,
        signal
      ),
      ensureSpanishGlosses(signal),
    ]);
    if (res.status === 404) {
      chapterCache.set(key, []);
      return [];
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando interlineal`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("Formato de interlineal no válido");
    const verses = (data as InterlinearVerse[]).map((verse) => ({
      verse: verse.verse,
      words: verse.words.map((word) => localizeWord(word, glosses)),
    }));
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

/* ---------- Léxico Strong ---------- */

/** Sustituye la glosa inglesa del token por la glosa corta en español; si no existe, la marca como inglesa. */
function localizeWord(word: WordToken, glosses: Record<string, string>): WordToken {
  const main = normalizeStrongs(word.strongs);
  for (const key of strongCandidates(main)) {
    const gloss = glosses[key];
    if (gloss) return { ...word, gloss, glossLang: "es" };
  }
  return { ...word, glossLang: "en" };
}

function toEntry(key: string, raw: RawLexiconEntry): LexiconEntry {
  const entry: LexiconEntry = {
    strongs: key,
    lemma: raw.lemma ?? "",
    translit: raw.translit ?? "",
    definition: raw.definition ?? "",
  };
  if (raw.gloss) entry.gloss = raw.gloss;
  if (raw.morph) entry.morph = raw.morph;
  if (raw.source) entry.source = raw.source;
  return entry;
}

async function ensureLexicon(url: string, signal?: AbortSignal): Promise<Record<string, RawLexiconEntry>> {
  const cached = lexiconCaches.get(url);
  if (cached) return cached;
  let inflight = lexiconInflight.get(url);
  if (!inflight) {
    inflight = fetchJsonMap<Record<string, RawLexiconEntry>>(url, "léxico", LEXICON_TIMEOUT_MS, signal)
      .then((data) => {
        lexiconCaches.set(url, data);
        return data;
      })
      .finally(() => {
        lexiconInflight.delete(url);
      });
    lexiconInflight.set(url, inflight);
  }
  return inflight;
}

/**
 * Carga el léxico si hace falta y devuelve la entrada del código Strong (o null).
 * Busca primero en español y, si el código no existe, cae al léxico inglés (lang: "en").
 */
export async function lookupStrong(strong: string, signal?: AbortSignal): Promise<LexiconEntry | null> {
  const candidates = strongCandidates(normalizeStrongs(strong) || strong);
  const es = await ensureLexicon(LEXICON_ES_URL, signal);
  for (const key of candidates) {
    const raw = es[key];
    if (raw) return { ...toEntry(key, raw), lang: "es" };
  }
  const en = await ensureLexicon(LEXICON_EN_URL, signal);
  for (const key of candidates) {
    const raw = en[key];
    if (raw) return { ...toEntry(key, raw), lang: "en" };
  }
  return null;
}
