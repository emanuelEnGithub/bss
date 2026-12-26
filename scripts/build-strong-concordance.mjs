// Genera public/data/strongs/es/concordance.json a partir del interlineal compacto.
// Mapa: código Strong principal (H0430G, G2980, ...) → ["bookFile_chapter:verse", ...]
// Uso: node scripts/build-strong-concordance.mjs
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import path from "node:path";

const INTERLINEAR_DIR = path.resolve("public/data/interlinear");
const OUT = path.resolve("public/data/strongs/es/concordance.json");

function mainStrong(raw) {
  const codes = (String(raw ?? "").toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  return codes.find((c) => !/^[HG]9\d{3}/.test(c)) ?? codes[0] ?? "";
}

const map = new Map();
const files = readdirSync(INTERLINEAR_DIR).filter((f) => f.endsWith(".json"));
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
      const code = mainStrong(raw);
      if (!code) continue;
      let list = map.get(code);
      if (!list) {
        list = [];
        map.set(code, list);
      }
      if (list[list.length - 1] !== ref) list.push(ref);
    }
  }
}

const sorted = {};
for (const code of [...map.keys()].sort()) sorted[code] = map.get(code);
writeFileSync(OUT, JSON.stringify(sorted));
console.log(
  `concordancia: ${Object.keys(sorted).length} códigos, ${files.length} capítulos, ${(
    statSync(OUT).size / 1024
  ).toFixed(0)} KB`
);
