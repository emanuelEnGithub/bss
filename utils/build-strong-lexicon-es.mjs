/**
 * Genera el léxico Strong en español y las glosas cortas en español para Study Suite / BBS.
 *
 * Fuentes:
 *   es-419_uhl  (Door43, Idiomas Puentes) — léxico hebreo/arameo en español, CC BY-SA 4.0
 *   es-419_ugl  (Door43, Idiomas Puentes) — léxico griego en español, CC BY-SA 4.0
 *   bcv-commons/strongs, glosses/spa.tsv (Hugging Face) — glosas cortas en español, CC BY-SA 4.0
 *   public/data/strongs/lexicon.json — léxico inglés (solo para transliteración y morph de respaldo)
 *
 * Salida:
 *   public/data/strongs/es/lexicon_es.json  → mapa strong -> { lemma, translit?, gloss, definition, morph?, source? }
 *   public/data/strongs/es/glosses_es.json  → mapa strong -> glosa corta en español
 *
 * Uso:
 *   node utils/build-strong-lexicon-es.mjs [--uhl <carpeta>] [--ugl <carpeta>] [--glosses <tsv>] [--en <lexicon.json>]
 *
 * Sin argumentos, descarga las fuentes a una carpeta temporal.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, "public", "data", "strongs", "es");
const EN_LEXICON = join(ROOT, "public", "data", "strongs", "lexicon.json");

const UHL_TARBALL = "https://git.door43.org/es-419_gl/es-419_uhl/archive/master.tar.gz";
const UGL_TARBALL = "https://git.door43.org/es-419_gl/es-419_ugl/archive/master.tar.gz";
const GLOSSES_TSV = "https://huggingface.co/datasets/bcv-commons/strongs/resolve/main/glosses/spa.tsv";

function parseArgs(argv) {
  const args = { uhl: null, ugl: null, glosses: null, en: EN_LEXICON };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--uhl" && argv[i + 1]) args.uhl = argv[++i];
    else if (argv[i] === "--ugl" && argv[i + 1]) args.ugl = argv[++i];
    else if (argv[i] === "--glosses" && argv[i + 1]) args.glosses = argv[++i];
    else if (argv[i] === "--en" && argv[i + 1]) args.en = argv[++i];
  }
  return args;
}

function download(url, file) {
  if (existsSync(file)) return file;
  console.log(`Descargando ${url}…`);
  execFileSync("curl", ["-sSL", "--fail", "-o", file, url], { stdio: "inherit" });
  return file;
}

function resolveRepo(arg, name) {
  if (arg) return join(arg, "content");
  const dir = join(tmpdir(), "eslex", name);
  if (!existsSync(join(dir, "content"))) {
    mkdirSync(dir, { recursive: true });
    const tar = download(name === "es-419_uhl" ? UHL_TARBALL : UGL_TARBALL, join(tmpdir(), "eslex", `${name}.tar.gz`));
    execFileSync("tar", ["-xzf", tar, "-C", dir, "--strip-components=1"], { stdio: "inherit" });
  }
  return join(dir, "content");
}

function resolveGlosses(arg) {
  if (arg) return arg;
  const file = join(tmpdir(), "eslex", "spa_glosses.tsv");
  mkdirSync(join(tmpdir(), "eslex"), { recursive: true });
  return download(GLOSSES_TSV, file);
}

/** Clave canónica del léxico: H/G + 4 dígitos mínimo + sufijo opcional en mayúscula (H7225, H1121A, G0001, G0026). */
function canonicalKey(strong) {
  const m = String(strong ?? "").trim().match(/^([HG])0*(\d+)([A-Za-z]?)$/);
  if (!m) return "";
  return `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}${(m[3] ?? "").toUpperCase()}`;
}

/** Claves de respaldo en el léxico inglés: [base+sufijo, base] o [base, baseG, baseH, baseA, baseB]. */
function strongCandidates(code) {
  const m = canonicalKey(code).match(/^([HG]\d{4,})([A-Z]?)$/);
  if (!m) return [];
  return m[2] ? [`${m[1]}${m[2]}`, m[1]] : [m[1], `${m[1]}G`, `${m[1]}H`, `${m[1]}A`, `${m[1]}B`];
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/** Definición en español a partir de los sentidos de la entrada. */
function sensesDefinition(entry) {
  const senses = Array.isArray(entry.senses) ? entry.senses : [];
  const parts = senses
    .map((s) => {
      const def = cleanText(s.definition);
      if (!def) return "";
      const glosses = (s.glosses ?? []).map(cleanText).filter(Boolean);
      return glosses.length ? `${def}: ${glosses.join(", ")}` : def;
    })
    .filter(Boolean);
  // Si la fuente aún no tradujo un sentido, se marca como inglés en el propio texto.
  return parts.map((p, i) => `${i + 1}) ${p}`).join(" ");
}

function readGlosses(file) {
  const rows = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#"));
  const header = rows.shift().split("\t");
  const iStrong = header.indexOf("strong");
  const iGloss = header.indexOf("gloss");
  const iMethods = header.indexOf("methods");
  const iSources = header.indexOf("sources");
  // Preferimos glosas de diccionario (ubs-dict/lexicon) sobre las generadas por LLM.
  const best = new Map();
  for (const line of rows) {
    const cols = line.split("\t");
    const key = canonicalKey(cols[iStrong]);
    const gloss = cleanText(cols[iGloss]);
    if (!key || !gloss) continue;
    const rank = cols[iMethods]?.includes("lexicon") || cols[iSources]?.includes("ubs-dict") ? 0 : 1;
    const prev = best.get(key);
    if (!prev || rank < prev.rank) best.set(key, { gloss, rank });
  }
  return new Map([...best].map(([k, v]) => [k, v.gloss]));
}

function buildSpanishLexicon(contentDir, glossMap, enLexicon, langCode, out) {
  let files = 0;
  let entries = 0;
  let translatedEnglish = 0;
  for (const file of readdirSync(contentDir)) {
    if (!file.endsWith(".json")) continue;
    let raw;
    try {
      raw = JSON.parse(readFileSync(join(contentDir, file), "utf8"));
    } catch {
      continue;
    }
    files += 1;
    for (const entry of raw.entries ?? []) {
      const key = canonicalKey(entry.strong);
      if (!key || out[key]) continue; // en la fuente hay códigos repetidos (p.ej. H1004); se conserva la primera ficha
      const senses = Array.isArray(entry.senses) ? entry.senses : [];
      const firstGlosses = (senses.find((s) => s.glosses?.length)?.glosses ?? []).map(cleanText).filter(Boolean);
      const brief = cleanText(raw.brief);
      const gloss =
        glossMap.get(key) ||
        (firstGlosses.length ? firstGlosses.slice(0, 3).join(", ") : "") ||
        brief.split(",")[0];
      const definition = sensesDefinition(entry) || cleanText(raw.long) || brief;
      if (!definition && !gloss) continue;

      const en = strongCandidates(key).map((c) => enLexicon[c]).find(Boolean);
      const esEntry = {
        lemma: cleanText(entry.lemma),
        translit: en?.translit ?? "",
        gloss: gloss || "",
        definition,
        morph: (entry.pos ?? []).map(cleanText).filter(Boolean).join(", ") || en?.morph || "",
      };
      if (entry.source) {
        esEntry.source = String(entry.source);
        translatedEnglish += 1;
      }
      out[key] = esEntry;
      entries += 1;
      // Glosa corta de respaldo para tokens cuando el Strong con sufijo no está en la TSV.
      if (esEntry.gloss && !glossMap.has(key)) glossMap.set(key, esEntry.gloss);
    }
  }
  console.log(`${langCode}: ${entries} entradas de ${files} archivos (${translatedEnglish} traducidas del inglés)`);
  return entries;
}

/** Léxico inglés de respaldo: completo (lexicon.json) o reunido desde sus shards. */
function loadEnglishLexicon(file) {
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const shardsDir = join(ROOT, "public", "data", "strongs", "en", "shards");
  const out = {};
  if (existsSync(shardsDir)) {
    for (const f of readdirSync(shardsDir)) {
      if (f.endsWith(".json")) Object.assign(out, JSON.parse(readFileSync(join(shardsDir, f), "utf8")));
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(join(tmpdir(), "eslex"), { recursive: true });
  const uhlDir = resolveRepo(args.uhl, "es-419_uhl");
  const uglDir = resolveRepo(args.ugl, "es-419_ugl");
  const glossesFile = resolveGlosses(args.glosses);
  const enLexicon = loadEnglishLexicon(args.en);

  const glossMap = readGlosses(glossesFile);
  const out = {};
  buildSpanishLexicon(uhlDir, glossMap, enLexicon, "UHL", out);
  buildSpanishLexicon(uglDir, glossMap, enLexicon, "UGL", out);

  // Glosas en español: las de la TSV más las derivadas del léxico para códigos con sufijo.
  const glosses = {};
  for (const [key, value] of glossMap) glosses[key] = value;
  for (const [key, entry] of Object.entries(out)) if (!glosses[key] && entry.gloss) glosses[key] = entry.gloss;

  mkdirSync(OUT_DIR, { recursive: true });
  const lexFile = join(OUT_DIR, "lexicon_es.json");
  const glossFile = join(OUT_DIR, "glosses_es.json");
  writeFileSync(lexFile, JSON.stringify(out));
  writeFileSync(glossFile, JSON.stringify(glosses));
  console.log(
    `Léxico en español: ${Object.keys(out).length} entradas, ${(statSync(lexFile).size / 1048576).toFixed(2)} MB`
  );
  console.log(
    `Glosas en español: ${Object.keys(glosses).length} códigos, ${(statSync(glossFile).size / 1024).toFixed(0)} KB`
  );
}

main();
