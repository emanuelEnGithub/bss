/**
 * Extrae y compacta los datos españoles de MCR 3.0 (Multilingual Central Repository)
 * a partir de la tabla WN-LMF/OMW `wn-data-spa.tab` (formato offset-pos \t lemma \t lemma).
 *
 * Fuente incluida en utils/sources/mcr30/wn-data-spa.tab:
 *   - Multilingual Central Repository (MCR) 3.0, datos españoles.
 *   - Distribución agregada en Open Multilingual Wordnet (OMW) 1.4 / NLTK omw-1.4
 *     (paquete `omw-1.4.zip`, carpeta `mcr/`).
 *   - Licencia: CC BY 3.0 (ver utils/sources/mcr30/LICENSE).
 *
 * La tabla OMW solo contiene la relación `lemma` (términos del mismo synset).
 * No aporta relaciones jerárquicas ni derivativas; por eso la extracción no
 * inventa relaciones y la clasificación semántica se hace al consumir el
 * recurso (src/core/search/mcr.ts).
 *
 * Salida (compacta, carga diferida por prefijo de 2 caracteres):
 *   public/data/linguistic/mcr-es/meta.json
 *   public/data/linguistic/mcr-es/shards/{prefijo}.json
 *   public/data/linguistic/mcr-es/quality.json
 *
 * Cada shard: { "<lema normalizado>": [[idSynset, [terminos...]], ...], ... }
 * quality.json: estadísticas, { lema: [nºSentidos, categorías, formaOriginal] }
 * y homographRisks (lemas cuya forma más frecuente en el corpus tiene otra
 * sílaba tónica; p. ej. venia/venía).
 *
 * Uso: node utils/build-mcr-es.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "utils", "sources", "mcr30", "wn-data-spa.tab");
const OUT = join(ROOT, "public", "data", "linguistic", "mcr-es");
const SHARDS = join(OUT, "shards");
const LEXICON = join(ROOT, "public", "data", "search", "lexicon.json");

export function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function shardPrefix(lemma) {
  const p = normalize(lemma).slice(0, 2);
  return /^[a-z0-9]{2}$/.test(p) ? p : "__";
}

const VOWELS = "aeiouü";
const ACCENTED = "áéíóú";

/**
 * Índice de la vocal tónica (posición en la palabra) según reglas generales
 * del español: tilde explícita o, si no la hay, llana si termina en vocal,
 * n o s; aguda en el resto.
 */
export function stressVowelIndex(word) {
  const w = String(word ?? "").toLowerCase();
  const acc = [...w].findIndex((ch) => ACCENTED.includes(ch));
  if (acc >= 0) return acc;
  const syllables = [];
  let lastVowel = -2;
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    if (!VOWELS.includes(ch)) continue;
    const strong = "aeo".includes(ch);
    if (syllables.length === 0) {
      syllables.push({ nucleus: i, hasStrong: strong });
    } else {
      const cur = syllables[syllables.length - 1];
      const adjacent = i === lastVowel + 1;
      if (adjacent && !(strong && cur.hasStrong)) {
        if (strong) {
          cur.nucleus = i;
          cur.hasStrong = true;
        }
      } else {
        syllables.push({ nucleus: i, hasStrong: strong });
      }
    }
    lastVowel = i;
  }
  if (syllables.length === 0) return -1;
  const lastChar = w[w.length - 1] || "";
  const llana = /[aeiouns]/.test(lastChar);
  const index = llana ? Math.max(0, syllables.length - 2) : syllables.length - 1;
  return syllables[index].nucleus;
}

function main() {
  if (!existsSync(SRC)) throw new Error(`No existe la fuente MCR: ${SRC}`);
  const raw = readFileSync(SRC, "utf8");

  /** synsetId -> Map<normalized, display> */
  const synsetTerms = new Map();
  /** lemma normalizado -> Set<synsetId> */
  const lemmaSynsets = new Map();
  /** lemma normalizado -> forma original MCR (Display) */
  const lemmaDisplay = new Map();
  const synsetPos = new Map();
  let pairCount = 0;

  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const synsetId = parts[0].trim();
    const rel = parts[1].trim();
    const display = parts[2].trim();
    if (!/^\d{8}-[asvrn]$/.test(synsetId)) continue;
    if (rel !== "lemma") continue;
    // Solo términos con contenido alfanumérico y sin paréntesis de variantes.
    if (!display || /[()[\]{}]/.test(display)) continue;
    const norm = normalize(display);
    if (norm.length < 2 || !/^[a-z0-9 ]+$/.test(norm)) continue;
    // Limitar frases muy largas (perífrasis) para no expandir en exceso.
    if (norm.split(" ").length > 5) continue;
    let terms = synsetTerms.get(synsetId);
    if (!terms) {
      terms = new Map();
      synsetTerms.set(synsetId, terms);
      synsetPos.set(synsetId, synsetId.slice(-1));
    }
    if (!terms.has(norm)) terms.set(norm, display.toLowerCase());
    let list = lemmaSynsets.get(norm);
    if (!list) {
      list = new Set();
      lemmaSynsets.set(norm, list);
    }
    if (!list.has(synsetId)) {
      list.add(synsetId);
      pairCount += 1;
    }
    if (!lemmaDisplay.has(norm)) lemmaDisplay.set(norm, display);
  }

  if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
  mkdirSync(SHARDS, { recursive: true });

  /** prefix -> Map<lemma, Array<[synsetId, string[]]>> */
  const shards = new Map();
  const lemmaQuality = {};
  const sizes = [];
  for (const [lemma, ids] of lemmaSynsets) {
    const prefix = shardPrefix(lemma);
    let bucket = shards.get(prefix);
    if (!bucket) {
      bucket = new Map();
      shards.set(prefix, bucket);
    }
    const entries = [];
    for (const id of [...ids].sort()) {
      const terms = synsetTerms.get(id);
      if (!terms) continue;
      entries.push([id, [...terms.keys()].sort()]);
    }
    bucket.set(lemma, entries);
    const pos = [...new Set([...ids].map((id) => synsetPos.get(id) || "n"))].sort().join("");
    lemmaQuality[lemma] = [ids.size, pos, lemmaDisplay.get(lemma) || lemma];
  }

  let totalBytes = 0;
  let shardCount = 0;
  for (const prefix of [...shards.keys()].sort()) {
    const obj = {};
    const bucket = shards.get(prefix);
    for (const lemma of [...bucket.keys()].sort()) obj[lemma] = bucket.get(lemma);
    const file = join(SHARDS, `${prefix}.json`);
    writeFileSync(file, JSON.stringify(obj));
    totalBytes += statSync(file).size;
    shardCount += 1;
  }

  // Estadísticas de synsets y homógrafos por tildes frente al corpus.
  let singleWordPairs = 0;
  let multiWordPairs = 0;
  let synsetsWithSynonyms = 0;
  const sizeDist = {};
  for (const terms of synsetTerms.values()) {
    const size = terms.size;
    sizes.push(size);
    sizeDist[size] = (sizeDist[size] || 0) + 1;
    if (size > 1) synsetsWithSynonyms += 1;
    for (const term of terms.keys()) {
      if (term.includes(" ")) multiWordPairs += 1;
      else singleWordPairs += 1;
    }
  }

  let corpusDisplay = new Map();
  if (existsSync(LEXICON)) {
    try {
      const rows = JSON.parse(readFileSync(LEXICON, "utf8"));
      if (Array.isArray(rows)) corpusDisplay = new Map(rows.map((r) => [r[1], r[0]]));
    } catch {
      corpusDisplay = new Map();
    }
  }
  const homographRisks = {};
  for (const [lemma, display] of [...lemmaDisplay.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const corpus = corpusDisplay.get(lemma);
    if (!corpus) continue;
    const mcrLower = display.toLowerCase();
    const corpusLower = String(corpus).toLowerCase();
    if (normalize(mcrLower) !== normalize(corpusLower)) continue;
    if (mcrLower === corpusLower) continue;
    const mcrStress = stressVowelIndex(mcrLower);
    const corpusStress = stressVowelIndex(corpusLower);
    if (mcrStress !== corpusStress) {
      homographRisks[lemma] = { mcr: mcrLower, corpus: corpusLower };
    }
  }

  const meta = {
    schemaVersion: 2,
    source: "Multilingual Central Repository (MCR) 3.0",
    distribution: "Open Multilingual Wordnet 1.4 (NLTK omw-1.4, mcr/wn-data-spa.tab)",
    sourceUrl: "https://adimen.ehu.eus/web/MCR/",
    distributionUrl: "https://omwn.org/",
    language: "es",
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    citation:
      "González-Agirre, Laparra & Rigau (2012). Multilingual Central Repository version 3.0: upgrading a very large lexical knowledge base. GWC 2012.",
    attribution:
      "Datos léxicos derivados de MCR 3.0 (IXA Group, Universidad del País Vasco), distribuidos bajo CC BY 3.0.",
    lemmaCount: lemmaSynsets.size,
    synsetCount: synsetTerms.size,
    pairCount,
    shardCount,
    shardPrefix: 2,
    relations: ["mismo synset: sinónimos (relación lemma de OMW)"],
    relationTypes: {
      synonymSameSynset: true,
      derivational: false,
      hierarchical: false,
      associative: false,
    },
    derivationalRelations: 0,
    synsetStats: {
      withSynonyms: synsetsWithSynonyms,
      singleTerm: sizeDist[1] || 0,
      maxTerms: sizes.length ? Math.max(...sizes) : 0,
      sizeDistribution: sizeDist,
    },
    pairStats: {
      singleWord: singleWordPairs,
      multiWord: multiWordPairs,
    },
    homographRiskCount: Object.keys(homographRisks).length,
    qualityFile: "quality.json",
    qualitySchema: "lema -> [nºSentidos, categorías MCR, formaOriginal]",
  };
  writeFileSync(join(OUT, "meta.json"), JSON.stringify(meta, null, 2));
  writeFileSync(
    join(OUT, "quality.json"),
    JSON.stringify({
      schemaVersion: 1,
      generated: "determinista",
      stats: {
        lemmas: lemmaSynsets.size,
        synsets: synsetTerms.size,
        pairs: pairCount,
        homographRisks: Object.keys(homographRisks).length,
      },
      homographRisks,
      lemmas: lemmaQuality,
    })
  );

  console.log(
    `MCR-es: ${meta.lemmaCount} lemas, ${meta.synsetCount} synsets, ${pairCount} pares lema-synset, ${shardCount} shards (${(
      totalBytes / 1048576
    ).toFixed(2)} MB), ${Object.keys(homographRisks).length} riesgos de homografía`
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
