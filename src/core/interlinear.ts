/**
 * Interlineal (palabras hebreas/griegas) y léxico Strong.
 *
 * Datos estáticos generados por utils/build-interlinear-data.mjs, utils/build-interlinear-compact.mjs
 * y utils/build-strong-shards.mjs:
 *   public/data/interlinear/{bookFile}_{chapter}.json  interlineal compacto por capítulo
 *   public/data/strongs/es/shards/{H0..G9}.json        léxico en español en shards (Door43 es-419 UHL/UGL y bcv-commons, CC BY-SA 4.0)
 *   public/data/strongs/es/manifest.json               regla strong → shard y lista de shards
 *   public/data/strongs/es/glosses_es.json             glosas cortas en español
 *   public/data/strongs/en/shards/{H0..G9}.json        léxico en inglés en shards (respaldo: STEPBible TBESH/TBESG, CC BY 4.0)
 *   public/data/strongs/en/manifest.json
 *
 * Nada se carga completo: el interlineal se pide por capítulo y del léxico solo el shard
 * del código consultado. Todo pasa por caché de memoria e IndexedDB.
 * Interlineal: GabeBrPierce/bible-interlinear (STEPBible TAHOT/TAGNT, CC BY 4.0).
 */
import { idbGet, idbSet } from "./cache/idb.ts";

const INTERLINEAR_BASE = "/data/interlinear";
const GLOSSES_ES_URL = "/data/strongs/es/glosses_es.json";
const CONCORDANCE_BASE = "/data/strongs/concordance";
const LEXICON_BASES = { es: "/data/strongs/es", en: "/data/strongs/en" } as const;
type LexLang = keyof typeof LEXICON_BASES;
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
  /** Clase de palabra (POS). Procede del campo morph del léxico. */
  morph?: string;
  source?: string;
  /** Campos opcionales para la ficha Strong V2 (se omiten si no existen). */
  pos?: string;
  phonetic?: string;
  origin?: string;
  usage?: string;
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
  pos?: string;
  phonetic?: string;
  origin?: string;
  usage?: string;
}

interface LexiconManifest {
  shards?: Record<string, unknown>;
}

export interface ConcordanceEntry {
  ref: string;
  gloss: string;
}

interface ConcordanceManifest {
  shards?: Record<string, unknown>;
}

/* ---------- Cachés ---------- */

const chapterCache = new Map<string, InterlinearVerse[]>();
const chapterInflight = new Map<string, Promise<InterlinearVerse[]>>();
const shardCache = new Map<string, Record<string, RawLexiconEntry> | null>();
const shardInflight = new Map<string, Promise<Record<string, RawLexiconEntry> | null>>();
const manifestCache = new Map<LexLang, LexiconManifest | null>();
let glossesEsCache: Record<string, string> | null = null;
let glossesEsInflight: Promise<Record<string, string>> | null = null;
let concordanceManifestCache: ConcordanceManifest | null | undefined;
let concordanceManifestInflight: Promise<ConcordanceManifest | null> | null = null;
const concordanceShardCache = new Map<string, Record<string, [string, string][]> | null>();
const concordanceShardInflight = new Map<string, Promise<Record<string, [string, string][]> | null>>();

/** Vacía todas las cachés en memoria del interlineal, léxico Strong y concordancia. */
export function clearInterlinearCache(): void {
  chapterCache.clear();
  shardCache.clear();
  manifestCache.clear();
  glossesEsCache = null;
  concordanceManifestCache = undefined;
  concordanceShardCache.clear();
}

/* ---------- Strong ---------- */

/**
 * Normaliza las enumeraciones del léxico Strong a una lista limpia:
 *   "1) hablar ... 2) susurrar" → "1. hablar ...\n2. susurrar"
 * También convierte "1)=", "1) =" y "(1)". No toca códigos Strong (H0430G), referencias
 * (Gén 1:1) ni rangos (1-2).
 */
export function formatStrongEnumeration(raw: string): string {
  let text = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
  if (!text) return "";

  // Marcadores "1)", "1) =", "1)=" y "(1)" precedidos por inicio, espacio o puntuación.
  text = text.replace(
    /(^|[\s;:,.])(?:\((\d{1,2})\)|(\d{1,2})\s*\))\s*=?\s*/g,
    (_m, pre: string, paren: string | undefined, close: string | undefined) => {
      const n = paren ?? close ?? "";
      const keep = pre === "\n" || pre === " " ? "" : pre;
      return `${keep}\n${n}. `;
    }
  );

  text = text
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return "";
      // Línea ya enumerada: "1. ...", "2) ...", "(3) ...", "4)= ...".
      const m = trimmed.match(/^\(?(\d{1,2})\)?\s*[.)=]\s*(.*)$/);
      if (m) return `${m[1]}. ${m[2].replace(/^\s+/, "")}`;
      return trimmed.replace(/[ \t]+/g, " ");
    })
    .filter((line, i, arr) => line !== "" || (i > 0 && arr[i - 1] !== ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}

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
 * Shard determinista de un código Strong: letra + primer dígito de la base normalizada
 * a 4 dígitos como mínimo (H0430G → H0, H7225 → H7, G0026 → G0, G10000 → G1).
 * Misma regla que utils/build-strong-shards.mjs.
 */
export function lexiconShard(strong: string): string | null {
  const m = String(strong ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return null;
  const base = String(parseInt(m[2], 10)).padStart(4, "0");
  return `${m[1]}${base[0]}`;
}

/**
 * Código Strong canónico para mostrar y consultar: H/G + base con 4 dígitos mínimo + sufijo.
 * "g2980" → "G2980", "H430G" → "H0430G". Si no es un código válido, devuelve el texto en mayúsculas.
 */
export function canonicalStrongCode(raw: string): string {
  const code = normalizeStrongs(raw) || String(raw ?? "").toUpperCase().replace(/\s+/g, "");
  const m = code.match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return code;
  return `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}${m[3] ?? ""}`;
}

/**
 * Shard determinista de concordancia: letra + primeros 2 dígitos de la base Strong
 * con 4 dígitos mínimo (H0430G → H04, G2980 → G29). Misma regla que el script de build.
 */
export function concordanceShard(strong: string): string | null {
  const m = String(strong ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return null;
  const base = String(parseInt(m[2], 10)).padStart(4, "0");
  return `${m[1]}${base.slice(0, 2)}`;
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
    glossesEsInflight = (async () => {
      const stored = await idbGet<Record<string, string>>("glosses:es");
      if (stored && typeof stored === "object" && !Array.isArray(stored)) {
        glossesEsCache = stored;
        return stored;
      }
      const data = await fetchJsonMap<Record<string, string>>(GLOSSES_ES_URL, "glosas", LEXICON_TIMEOUT_MS, signal);
      glossesEsCache = data;
      void idbSet("glosses:es", data);
      return data;
    })().finally(() => {
      glossesEsInflight = null;
    });
  }
  return glossesEsInflight;
}

/* ---------- Concordancia en shards (carga perezosa) ---------- */

async function ensureConcordanceManifest(signal?: AbortSignal): Promise<ConcordanceManifest | null> {
  if (concordanceManifestCache !== undefined) return concordanceManifestCache;
  if (!concordanceManifestInflight) {
    concordanceManifestInflight = (async () => {
      try {
        const stored = await idbGet<ConcordanceManifest>("concordance:manifest");
        if (stored && typeof stored === "object" && !Array.isArray(stored)) {
          concordanceManifestCache = stored;
          return stored;
        }
        const data = await fetchJsonMap<ConcordanceManifest>(
          `${CONCORDANCE_BASE}/manifest.json`,
          "concordancia",
          LEXICON_TIMEOUT_MS,
          signal
        );
        concordanceManifestCache = data;
        void idbSet("concordance:manifest", data);
        return data;
      } catch {
        concordanceManifestCache = null;
        return null;
      }
    })().finally(() => {
      concordanceManifestInflight = null;
    });
  }
  return concordanceManifestInflight;
}

/** Carga solo el shard de concordancia consultado (memoria → IndexedDB → red). */
async function loadConcordanceShard(
  shard: string,
  signal?: AbortSignal
): Promise<Record<string, [string, string][]> | null> {
  if (concordanceShardCache.has(shard)) return concordanceShardCache.get(shard) ?? null;
  const inflight = concordanceShardInflight.get(shard);
  if (inflight) return inflight;

  const promise = (async (): Promise<Record<string, [string, string][]> | null> => {
    const manifest = await ensureConcordanceManifest(signal);
    if (manifest?.shards && !Object.prototype.hasOwnProperty.call(manifest.shards, shard)) {
      concordanceShardCache.set(shard, null);
      return null;
    }
    const idbKey = `concordance:shard:${shard}`;
    const stored = await idbGet<Record<string, [string, string][]>>(idbKey);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      concordanceShardCache.set(shard, stored);
      return stored;
    }
    const res = await fetchWithTimeout(
      `${CONCORDANCE_BASE}/${encodeURIComponent(shard)}.json`,
      LEXICON_TIMEOUT_MS,
      signal
    );
    if (res.status === 404) {
      concordanceShardCache.set(shard, null);
      return null;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando concordancia`);
    const data = await res.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Formato de concordancia no válido");
    }
    const map = data as Record<string, [string, string][]>;
    concordanceShardCache.set(shard, map);
    void idbSet(idbKey, map);
    return map;
  })().finally(() => {
    concordanceShardInflight.delete(shard);
  });

  concordanceShardInflight.set(shard, promise);
  return promise;
}

/**
 * Devuelve las apariciones (ref + glosa ES del token) de un código Strong.
 * Solo carga el shard determinado por el código; prueba los candidatos habituales.
 */
export async function lookupStrongConcordance(
  strong: string,
  signal?: AbortSignal
): Promise<ConcordanceEntry[]> {
  const code = canonicalStrongCode(strong);
  const candidates = strongCandidates(code);
  const shard = concordanceShard(code);
  if (!shard || candidates.length === 0) return [];
  const data = await loadConcordanceShard(shard, signal);
  if (!data) return [];
  for (const key of [code, ...candidates]) {
    const rows = data[key];
    if (Array.isArray(rows)) {
      return rows
        .filter((row) => Array.isArray(row) && typeof row[0] === "string")
        .map((row) => ({ ref: row[0], gloss: typeof row[1] === "string" ? row[1] : "" }));
    }
  }
  return [];
}

/* ---------- Interlineal por capítulo ---------- */

/**
 * Decodifica el formato compacto por capítulo:
 *   [[verse, [[original, translit, strongs, morph, gloss], ...]], ...]
 * y también acepta el formato legado con objetos { verse, words: [{ original, ... }] }.
 */
function decodeInterlinearChapter(data: unknown): InterlinearVerse[] {
  if (!Array.isArray(data)) throw new Error("Formato de interlineal no válido");
  const verses: InterlinearVerse[] = [];
  for (const item of data as any[]) {
    if (Array.isArray(item)) {
      const verseNum = Number(item[0]);
      const rawWords: any[] = Array.isArray(item[1]) ? item[1] : [];
      const words: WordToken[] = rawWords.map((w) => {
        if (Array.isArray(w)) {
          const [original, translit, strongs, fourth, fifth] = w;
          return {
            original: String(original ?? ""),
            translit: String(translit ?? ""),
            strongs: String(strongs ?? ""),
            gloss: String((w.length >= 5 ? fifth : fourth) ?? ""),
          };
        }
        return {
          original: String(w?.original ?? ""),
          translit: String(w?.translit ?? ""),
          strongs: String(w?.strongs ?? ""),
          gloss: String(w?.gloss ?? ""),
        };
      });
      verses.push({ verse: verseNum, words });
    } else if (item && typeof item === "object" && Array.isArray((item as InterlinearVerse).words)) {
      const v = item as InterlinearVerse;
      verses.push({
        verse: Number(v.verse),
        words: v.words.map((w) => ({
          original: String(w.original ?? ""),
          translit: String(w.translit ?? ""),
          strongs: String(w.strongs ?? ""),
          gloss: String(w.gloss ?? ""),
        })),
      });
    }
  }
  return verses;
}

/**
 * Carga el interlineal de un capítulo completo (array de versículos).
 * Orden: memoria → IndexedDB → red (archivo compacto plano; si no existe, formato legado).
 * Devuelve [] si el capítulo no tiene datos (404). Los errores de red se propagan.
 */
export async function loadInterlinearChapter(
  bookFile: string,
  chapter: number,
  signal?: AbortSignal
): Promise<InterlinearVerse[]> {
  const key = `${bookFile}_${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const inflight = chapterInflight.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<InterlinearVerse[]> => {
    const start = performance.now();
    const cacheKey = `interlinear:${key}`;
    let fromCache = false;
    let raw = await idbGet<InterlinearVerse[]>(cacheKey);

    const glossesPromise = ensureSpanishGlosses(signal);

    if (!Array.isArray(raw)) {
      let res = await fetchWithTimeout(
        `${INTERLINEAR_BASE}/${encodeURIComponent(key)}.json`,
        INTERLINEAR_TIMEOUT_MS,
        signal
      );
      if (res.status === 404) {
        // Compatibilidad con el formato antiguo por carpeta: interlinear/{bookFile}/{chapter}.json
        res = await fetchWithTimeout(
          `${INTERLINEAR_BASE}/${encodeURIComponent(bookFile)}/${chapter}.json`,
          INTERLINEAR_TIMEOUT_MS,
          signal
        );
      }
      if (res.status === 404) {
        void glossesPromise.catch(() => {});
        chapterCache.set(key, []);
        return [];
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} cargando interlineal`);
      raw = decodeInterlinearChapter(await res.json());
      void idbSet(cacheKey, raw);
    } else {
      fromCache = true;
    }

    const glosses = await glossesPromise;
    const verses = raw.map((verse) => ({
      verse: verse.verse,
      words: verse.words.map((word) => localizeWord(word, glosses)),
    }));
    chapterCache.set(key, verses);
    console.debug(
      `[perf] interlineal ${key}: ${(performance.now() - start).toFixed(1)} ms (${fromCache ? "IndexedDB" : "red"})`
    );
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

/* ---------- Léxico Strong en shards ---------- */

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
  if (raw.pos) entry.pos = raw.pos;
  if (raw.phonetic) entry.phonetic = raw.phonetic;
  if (raw.origin) entry.origin = raw.origin;
  if (raw.usage) entry.usage = raw.usage;
  return entry;
}

async function ensureManifest(lang: LexLang): Promise<LexiconManifest | null> {
  if (manifestCache.has(lang)) return manifestCache.get(lang) ?? null;
  try {
    const res = await fetchWithTimeout(`${LEXICON_BASES[lang]}/manifest.json`, LEXICON_TIMEOUT_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as LexiconManifest;
    manifestCache.set(lang, data);
    return data;
  } catch {
    // Si el manifest no está o falla, se intenta cargar el shard calculado igualmente.
    manifestCache.set(lang, null);
    return null;
  }
}

/**
 * Carga solo el shard que contiene el código (memoria → IndexedDB → red).
 * Devuelve null si el shard no existe. Nunca carga el léxico completo.
 */
async function loadLexiconShard(
  lang: LexLang,
  shard: string,
  signal?: AbortSignal
): Promise<Record<string, RawLexiconEntry> | null> {
  const key = `${lang}:${shard}`;
  if (shardCache.has(key)) return shardCache.get(key) ?? null;
  const inflight = shardInflight.get(key);
  if (inflight) return inflight;

  const promise = (async (): Promise<Record<string, RawLexiconEntry> | null> => {
    const manifest = await ensureManifest(lang);
    if (manifest?.shards && !Object.prototype.hasOwnProperty.call(manifest.shards, shard)) {
      shardCache.set(key, null);
      return null;
    }
    const idbKey = `lex:${key}`;
    const stored = await idbGet<Record<string, RawLexiconEntry>>(idbKey);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      shardCache.set(key, stored);
      return stored;
    }
    const res = await fetchWithTimeout(
      `${LEXICON_BASES[lang]}/shards/${shard}.json`,
      LEXICON_TIMEOUT_MS,
      signal
    );
    if (res.status === 404) {
      shardCache.set(key, null);
      return null;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} cargando léxico`);
    const data = await res.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Formato de léxico no válido");
    }
    const map = data as Record<string, RawLexiconEntry>;
    shardCache.set(key, map);
    void idbSet(idbKey, map);
    return map;
  })().finally(() => {
    shardInflight.delete(key);
  });

  shardInflight.set(key, promise);
  return promise;
}

async function lookupInLanguage(
  lang: LexLang,
  candidates: string[],
  signal?: AbortSignal
): Promise<{ key: string; raw: RawLexiconEntry } | null> {
  const tried = new Map<string, Record<string, RawLexiconEntry> | null>();
  for (const candidate of candidates) {
    const shard = lexiconShard(candidate);
    if (!shard) continue;
    let data = tried.get(shard);
    if (data === undefined) {
      data = await loadLexiconShard(lang, shard, signal);
      tried.set(shard, data);
    }
    const raw = data?.[candidate];
    if (raw) return { key: candidate, raw };
  }
  return null;
}

/**
 * Devuelve la entrada del código Strong consultando solo su shard.
 * Busca primero en español y, si el código no existe, cae al léxico inglés (lang: "en").
 */
export async function lookupStrong(strong: string, signal?: AbortSignal): Promise<LexiconEntry | null> {
  const start = performance.now();
  const code = normalizeStrongs(strong) || String(strong ?? "").toUpperCase().trim();
  const candidates = strongCandidates(code);
  if (candidates.length === 0) return null;

  const es = await lookupInLanguage("es", candidates, signal);
  if (es) {
    console.debug(
      `[perf] léxico ${es.key}: ${(performance.now() - start).toFixed(1)} ms (shard es ${lexiconShard(es.key)})`
    );
    return { ...toEntry(es.key, es.raw), lang: "es" };
  }
  const en = await lookupInLanguage("en", candidates, signal);
  if (en) {
    console.debug(
      `[perf] léxico ${en.key}: ${(performance.now() - start).toFixed(1)} ms (shard en ${lexiconShard(en.key)})`
    );
    return { ...toEntry(en.key, en.raw), lang: "en" };
  }
  return null;
}
