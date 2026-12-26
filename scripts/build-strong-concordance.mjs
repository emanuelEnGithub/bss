// Genera el índice ligero de concordancia por Strong a partir del interlineal compacto.
//
// Salidas:
//   public/data/strongs/concordance/manifest.json   regla, lista de shards y códigos
//   public/data/strongs/concordance/{H04,G29,...}.json
//     mapa código Strong → [[ref, glosa ES del token], ...]
//     ref = "bookFile_chapter:verse" (p. ej. "01_1:1")
//   public/data/strongs/es/concordance.json         legado (solo referencias, compatibilidad)
//
// Regla de shard: letra + primeros 2 dígitos de la base Strong con 4 dígitos mínimo.
//   H0430G → H04, G2980 → G29, H7225 → H72.
// La misma regla está en src/core/interlinear.ts (concordanceShard).
//
// Uso: node scripts/build-strong-concordance.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, statSync, existsSync } from "node:fs";
import path from "node:path";

const INTERLINEAR_DIR = path.resolve("public/data/interlinear");
const GLOSSES_ES = path.resolve("public/data/strongs/es/glosses_es.json");
const OUT_DIR = path.resolve("public/data/strongs/concordance");
const LEGACY_OUT = path.resolve("public/data/strongs/es/concordance.json");

/** Código Strong principal de un token (ignora marcadores gramaticales H9xxx/G9xxx). */
function mainStrong(raw) {
  const codes = (String(raw ?? "").toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  return codes.find((c) => !/^[HG]9\d{3}/.test(c)) ?? codes[0] ?? "";
}

/** Clave canónica: H/G + base con 4 dígitos mínimo + sufijo opcional. */
function canonicalStrong(code) {
  const m = String(code ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return "";
  return `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}${m[3] ?? ""}`;
}

/** Misma regla que strongCandidates() en src/core/interlinear.ts. */
function strongCandidates(code) {
  const m = String(code ?? "").toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return [];
  const base = `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}`;
  return m[3] ? [`${base}${m[3]}`, `${base}A`, `${base}B`, base] : [base, `${base}G`, `${base}H`, `${base}A`, `${base}B`];
}

export function concordanceShard(strong) {
  const canonical = canonicalStrong(strong);
  const m = canonical.match(/^([HG])(\d{4,})([A-Z]?)$/);
  if (!m) return "";
  return `${m[1]}${m[2].slice(0, 2)}`;
}

function glossFor(code, glosses) {
  for (const c of strongCandidates(code)) {
    if (glosses[c]) return glosses[c];
  }
  return "";
}

function compareRef(a, b) {
  const ma = /^(\d+)_(\d+):(\d+)$/.exec(a);
  const mb = /^(\d+)_(\d+):(\d+)$/.exec(b);
  if (!ma || !mb) return a.localeCompare(b);
  return (
    parseInt(ma[1], 10) - parseInt(mb[1], 10) ||
    parseInt(ma[2], 10) - parseInt(mb[2], 10) ||
    parseInt(ma[3], 10) - parseInt(mb[3], 10)
  );
}

function main() {
  const glosses = JSON.parse(readFileSync(GLOSSES_ES, "utf8"));
  const files = readdirSync(INTERLINEAR_DIR).filter((f) => f.endsWith(".json"));

  // código → Map(ref → glosa ES)
  const map = new Map();
  for (const file of files) {
    const key = file.replace(/\.json$/, "");
    const data = JSON.parse(readFileSync(path.join(INTERLINEAR_DIR, file), "utf8"));
    if (!Array.isArray(data)) continue;
    for (const item of data) {
      const verse = Array.isArray(item) ? Number(item[0]) : Number(item?.verse);
      const words = Array.isArray(item) ? item[1] : item?.words;
      if (!Number.isFinite(verse) || !Array.isArray(words)) continue;
      const ref = `${key}:${verse}`;
      for (const w of words) {
        const raw = Array.isArray(w) ? w[2] : w?.strongs;
        const code = canonicalStrong(mainStrong(raw));
        if (!code) continue;
        let refs = map.get(code);
        if (!refs) {
          refs = new Map();
          map.set(code, refs);
        }
        if (!refs.has(ref)) refs.set(ref, glossFor(code, glosses));
      }
    }
  }

  // Shards deterministas.
  const shards = new Map();
  let totalEntries = 0;
  for (const code of [...map.keys()].sort()) {
    const shard = concordanceShard(code);
    if (!shard) continue;
    let list = shards.get(shard);
    if (!list) {
      list = [];
      shards.set(shard, list);
    }
    const entries = [...map.get(code).entries()].sort(([a], [b]) => compareRef(a, b));
    totalEntries += entries.length;
    list.push([code, entries]);
  }

  mkdirSync(OUT_DIR, { recursive: true });
  for (const file of readdirSync(OUT_DIR)) {
    if (file.endsWith(".json")) rmSync(path.join(OUT_DIR, file));
  }

  const manifestShards = {};
  let totalBytes = 0;
  for (const shard of [...shards.keys()].sort()) {
    const list = shards.get(shard);
    const file = path.join(OUT_DIR, `${shard}.json`);
    const payload = JSON.stringify(Object.fromEntries(list));
    writeFileSync(file, payload);
    const bytes = statSync(file).size;
    totalBytes += bytes;
    const entries = list.reduce((sum, [, rows]) => sum + rows.length, 0);
    manifestShards[shard] = {
      file: `${shard}.json`,
      strongs: list.map(([code]) => code),
      entries,
      bytes,
    };
  }

  const manifest = {
    version: 1,
    rule: "letter + first 2 digits of the 4-digit-padded Strong base (H0430G -> H04, G2980 -> G29)",
    codes: map.size,
    entries: totalEntries,
    bytes: totalBytes,
    shards: manifestShards,
  };
  writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest));

  // Legado: mapa código → referencias (sin glosa). Se conserva por compatibilidad.
  if (existsSync(path.dirname(LEGACY_OUT))) {
    const legacy = {};
    for (const code of [...map.keys()].sort()) legacy[code] = [...map.get(code).keys()];
    writeFileSync(LEGACY_OUT, JSON.stringify(legacy));
  }

  console.log(
    `concordancia: ${map.size} códigos, ${totalEntries} entradas, ${shards.size} shards ` +
      `(${(totalBytes / 1048576).toFixed(2)} MB) desde ${files.length} capítulos interlineales`
  );
}

main();
