#!/usr/bin/env node
/**
 * Genera el índice compacto de libros RV1909 desde metadata.json.
 * Salida: public/data/rv1909/spa/index.json
 *   [{ file, bookName, chapters: [1, 2, …] }, …] ordenado por número de libro.
 *
 * Se usa en el arranque de la app (src/core/rv1909Loader.ts) para evitar
 * descargar y parsear metadata.json (~1,2 MB); metadata.json queda como respaldo.
 *
 * Uso: node utils/build-rv1909-index.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const META = path.join(ROOT, "public/data/rv1909/spa/metadata.json");
const OUT = path.join(ROOT, "public/data/rv1909/spa/index.json");

const bookNameFromScope = (scope) => scope.replace(/\s+\d+:\d+$/, "").trim();
const chapterFromScope = (scope) => {
  const m = scope.match(/(\d+):(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
};

const metadata = JSON.parse(readFileSync(META, "utf8"));
const ingredients = metadata.scripture_burrito?.ingredients;
if (!ingredients || typeof ingredients !== "object") {
  throw new Error("metadata.json no contiene scripture_burrito.ingredients");
}

const bookMap = new Map();
for (const [file, info] of Object.entries(ingredients)) {
  if (!/^json\/\d+\.content\.json$/.test(file)) continue;
  const scopeObj = info?.scope;
  if (!scopeObj || typeof scopeObj !== "object") continue;

  const scopeEntries = Object.values(scopeObj).flat();
  if (scopeEntries.length === 0) continue;

  const m = file.match(/^json\/(\d+)\.content\.json$/);
  const baseFile = m ? m[1] : file;
  const bookName = bookNameFromScope(scopeEntries[0]);

  let entry = bookMap.get(baseFile);
  if (!entry) {
    entry = { bookName, chapters: new Set() };
    bookMap.set(baseFile, entry);
  }
  for (const scope of scopeEntries) {
    const ch = chapterFromScope(scope);
    if (ch !== null) entry.chapters.add(ch);
  }
}

const entries = Array.from(bookMap.entries())
  .map(([file, data]) => ({
    file,
    bookName: data.bookName,
    chapters: Array.from(data.chapters).sort((a, b) => a - b),
  }))
  .sort(
    (a, b) =>
      parseInt(a.file.match(/\d+/)?.[0] ?? "0", 10) -
      parseInt(b.file.match(/\d+/)?.[0] ?? "0", 10)
  );

const json = JSON.stringify(entries);
writeFileSync(OUT, json);
console.log(
  `index.json escrito: ${entries.length} libros, ${Buffer.byteLength(json)} bytes`
);
