/**
 * Divide los léxicos Strong (español e inglés) en shards pequeños y deterministas
 * para no cargar nunca el léxico completo en runtime.
 *
 * Lee (si existe) el léxico completo; si no, reúne los shards ya generados:
 *   public/data/strongs/es/lexicon_es.json  → public/data/strongs/es/shards/{H0..H9,G0..G9}.json + manifest.json
 *   public/data/strongs/lexicon.json        → public/data/strongs/en/shards/{H0..H9,G0..G9}.json + manifest.json
 *
 * Regla determinista strong → shard:
 *   letra (H/G) + primer dígito de la base normalizada a 4 dígitos como mínimo.
 *   Ejemplos: H0430G → H0, H7225 → H7, G0026 → G0, G10000 → G1.
 *   La misma regla está en src/core/interlinear.ts (lexiconShard).
 *
 * Uso: node utils/build-strong-shards.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const ES_DIR = join(ROOT, "public", "data", "strongs", "es");
const EN_DIR = join(ROOT, "public", "data", "strongs");
const ES_FULL = join(ES_DIR, "lexicon_es.json");
const EN_FULL = join(EN_DIR, "lexicon.json");

/** Clave canónica: H/G + 4 dígitos mínimo + sufijo opcional en mayúscula. */
function canonicalKey(strong) {
  const m = String(strong ?? "").trim().match(/^([HG])0*(\d+)([A-Za-z]?)$/);
  if (!m) return "";
  return `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}${(m[3] ?? "").toUpperCase()}`;
}

/** Shard determinista de un código Strong (o "" si el código no es válido). */
export function shardForStrong(strong) {
  const key = canonicalKey(strong);
  const m = key.match(/^([HG])(\d{4,})([A-Z]?)$/);
  if (!m) return "";
  return `${m[1]}${m[2][0]}`;
}

function loadLexicon(fullPath, shardsDir) {
  const out = {};
  if (existsSync(fullPath)) {
    return JSON.parse(readFileSync(fullPath, "utf8"));
  }
  if (!existsSync(shardsDir)) return out;
  for (const file of readdirSync(shardsDir)) {
    if (!file.endsWith(".json")) continue;
    Object.assign(out, JSON.parse(readFileSync(join(shardsDir, file), "utf8")));
  }
  return out;
}

function writeShards(lexicon, outDir, label) {
  const shards = {};
  for (const [rawKey, entry] of Object.entries(lexicon)) {
    const key = canonicalKey(rawKey);
    const shard = shardForStrong(key);
    if (!key || !shard) continue;
    (shards[shard] ??= {})[key] = entry;
  }

  const shardsDir = join(outDir, "shards");
  mkdirSync(shardsDir, { recursive: true });
  // Borra shards antiguos que ya no correspondan.
  for (const file of readdirSync(shardsDir)) {
    if (file.endsWith(".json") && !shards[file.replace(/\.json$/, "")]) rmSync(join(shardsDir, file));
  }

  const manifestShards = {};
  let totalEntries = 0;
  let totalBytes = 0;
  for (const [shard, entries] of Object.entries(shards).sort(([a], [b]) => a.localeCompare(b))) {
    const file = join(shardsDir, `${shard}.json`);
    writeFileSync(file, JSON.stringify(entries));
    const bytes = statSync(file).size;
    manifestShards[shard] = { file: `shards/${shard}.json`, entries: Object.keys(entries).length, bytes };
    totalEntries += Object.keys(entries).length;
    totalBytes += bytes;
  }

  const manifest = {
    version: 1,
    rule: "letter + first digit of the 4-digit-padded Strong base (H0430G -> H0, G10000 -> G1)",
    entries: totalEntries,
    bytes: totalBytes,
    shards: manifestShards,
  };
  const manifestPath = join(outDir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));
  console.log(
    `${label}: ${totalEntries} entradas en ${Object.keys(shards).length} shards, ${(totalBytes / 1048576).toFixed(2)} MB (manifest ${statSync(manifestPath).size} B)`
  );
  return { totalEntries, totalBytes, shards: Object.keys(shards).length };
}

function main() {
  const esLexicon = loadLexicon(ES_FULL, join(ES_DIR, "shards"));
  const enLexicon = loadLexicon(EN_FULL, join(EN_DIR, "en", "shards"));
  if (Object.keys(esLexicon).length === 0) throw new Error(`No hay léxico español en ${ES_FULL}`);
  if (Object.keys(enLexicon).length === 0) throw new Error(`No hay léxico inglés en ${EN_FULL}`);

  writeShards(esLexicon, ES_DIR, "Léxico ES");
  writeShards(enLexicon, join(EN_DIR, "en"), "Léxico EN");

  // Los léxicos completos ya no se sirven al cliente; se eliminan de public/ si existen.
  if (existsSync(ES_FULL)) rmSync(ES_FULL);
  if (existsSync(EN_FULL)) rmSync(EN_FULL);
  console.log("Léxicos completos eliminados de public/data/strongs (solo quedan shards + manifest).");
}

if (import.meta.url === `file://${process.argv[1]}`) main();
