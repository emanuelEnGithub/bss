/**
 * Convierte el interlineal de formato verboso por capítulo a formato compacto plano:
 *   entrada: public/data/interlinear/{bookFile}/{chapter}.json
 *            [{ verse, words: [{ original, translit, strongs, gloss }] }]
 *   salida:  public/data/interlinear/{bookFile}_{chapter}.json
 *            [[verse, [[original, translit, strongs, morph, gloss], ...]], ...]
 *
 * Un archivo por capítulo, sin claves repetidas por palabra. Si ya existe la
 * fuente en formato plano también se puede reejecutar sin perder datos.
 *
 * Uso: node utils/build-interlinear-compact.mjs [--keep-legacy]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const BASE = join(ROOT, "public", "data", "interlinear");
const KEEP_LEGACY = process.argv.includes("--keep-legacy");

function toCompactVerse(v) {
  const verse = Number(v.verse ?? v[0]);
  const words = Array.isArray(v.words) ? v.words : v[1] ?? [];
  return [
    verse,
    words.map((w) =>
      Array.isArray(w)
        ? [String(w[0] ?? ""), String(w[1] ?? ""), String(w[2] ?? ""), String(w[3] ?? ""), String(w[4] ?? "")]
        : [String(w.original ?? ""), String(w.translit ?? ""), String(w.strongs ?? ""), String(w.morph ?? ""), String(w.gloss ?? "")]
    ),
  ];
}

function main() {
  if (!existsSync(BASE)) throw new Error(`No existe ${BASE}`);
  mkdirSync(BASE, { recursive: true });

  let files = 0;
  let verses = 0;
  let words = 0;
  let sourceBytes = 0;
  let outBytes = 0;

  const dirs = readdirSync(BASE, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{2}$/.test(d.name));
  for (const dir of dirs) {
    const dirPath = join(BASE, dir.name);
    for (const file of readdirSync(dirPath)) {
      if (!/^\d+\.json$/.test(file)) continue;
      const chapter = file.replace(/\.json$/, "");
      const srcPath = join(dirPath, file);
      sourceBytes += statSync(srcPath).size;
      const raw = JSON.parse(readFileSync(srcPath, "utf8"));
      if (!Array.isArray(raw)) continue;
      const compact = raw.map(toCompactVerse);
      for (const [, ws] of compact) {
        verses += 1;
        words += ws.length;
      }
      const outPath = join(BASE, `${dir.name}_${chapter}.json`);
      writeFileSync(outPath, JSON.stringify(compact));
      outBytes += statSync(outPath).size;
      files += 1;
    }
  }

  // Por si el script corre dos veces (ya no hay carpetas antiguas).
  let existingFlat = 0;
  for (const file of readdirSync(BASE)) {
    if (/^\d{2}_\d+\.json$/.test(file)) existingFlat += 1;
  }
  console.log(
    `Interlineal compacto: ${files} capítulos convertidos (${existingFlat} planos totales), ${verses} versículos, ${words} palabras`
  );
  if (files > 0) {
    console.log(
      `Tamaño fuente por capítulo: ${(sourceBytes / 1048576).toFixed(2)} MB → compacto: ${(outBytes / 1048576).toFixed(2)} MB`
    );
  }

  if (!KEEP_LEGACY && dirs.length > 0) {
    // Verifica que todos los capítulos tengan su archivo plano antes de borrar los antiguos.
    let missing = 0;
    for (const dir of dirs) {
      for (const file of readdirSync(join(BASE, dir.name))) {
        if (!/^\d+\.json$/.test(file)) continue;
        if (!existsSync(join(BASE, `${dir.name}_${file}`))) missing += 1;
      }
    }
    if (missing > 0) {
      console.error(`No se borran carpetas antiguas: faltan ${missing} archivos planos.`);
      process.exitCode = 1;
      return;
    }
    for (const dir of dirs) rmSync(join(BASE, dir.name), { recursive: true, force: true });
    console.log(`Carpetas antiguas por libro eliminadas (${dirs.length}).`);
  }
}

main();
