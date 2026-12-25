/**
 * Genera el índice de búsqueda léxico por libro para RV1909.
 *
 * Lee public/data/rv1909/spa/json/XX.content.json (66 libros) y escribe
 * public/data/rv1909/search/XX.json con un array compacto de objetos:
 *   { id, ref, number, chapter, text, norm }
 *
 * Uso: node utils/build-search-index.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "public", "data", "rv1909", "spa");
const OUT_DIR = join(ROOT, "public", "data", "rv1909", "search");
const META_PATH = join(ROOT, "public", "data", "rv1909", "spa", "metadata.json");

function cleanContent(raw) {
  let text = String(raw ?? "");
  text = text.replace(/<[^>]*>/g, ""); // quitar etiquetas HTML
  text = text.replace(/&nbsp;/g, " "); // quitar &nbsp;
  text = text.replace(/\{[^}]*}\s*/g, ""); // quitar marcadores ^{...}
  text = text.replace(/^\s*\d+\s+/, ""); // quitar número de versículo inicial
  text = text.replace(/\s+/g, " ").trim(); // normalizar espacios
  return text;
}

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // eliminar diacríticos/tildes
    .replace(/\s+/g, " ")
    .trim();
}

function parseRef(ref) {
  const m = String(ref ?? "").match(/(\d+):(\d+)$/);
  const chapter = m ? parseInt(m[1], 10) : 0;
  const verse = m ? parseInt(m[2], 10) : 0;
  return { chapter, verse };
}

function main() {
  const metadata = JSON.parse(readFileSync(META_PATH, "utf8"));
  const ingredients = metadata.scripture_burrito?.ingredients;
  if (!ingredients || typeof ingredients !== "object") {
    throw new Error("metadata.json no contiene scripture_burrito.ingredients");
  }

  const files = [];
  for (const file of Object.keys(ingredients)) {
    if (/^json\/\d+\.content\.json$/.test(file)) {
      const num = parseInt(file.match(/\d+/)[0], 10);
      files.push({ num, file });
    }
  }
  files.sort((a, b) => a.num - b.num);

  if (files.length !== 66) {
    throw new Error(`Se esperaban 66 libros, se encontraron ${files.length}`);
  }

  mkdirSync(OUT_DIR, { recursive: true });

  let totalVerses = 0;
  for (const { num, file } of files) {
    const bookFile = String(num).padStart(2, "0"); // "01" .. "66"
    const srcPath = join(SRC_DIR, file);
    const verses = JSON.parse(readFileSync(srcPath, "utf8"));
    if (!Array.isArray(verses)) {
      throw new Error(`${file} no es un array`);
    }

    const index = verses.map((v) => {
      const { chapter, verse: number } = parseRef(v.title);
      const text = cleanContent(v.content);
      return {
        id: v.content_id || v.index_reference || `rv1909-${Math.random()}`,
        ref: v.title || "",
        number,
        chapter,
        text,
        norm: normalize(text),
      };
    });

    writeFileSync(join(OUT_DIR, `${bookFile}.json`), JSON.stringify(index));
    totalVerses += index.length;
    console.log(`OK ${bookFile}.json (${index.length} versículos)`);
  }

  console.log(`\nGenerados ${files.length} archivos de índice, ${totalVerses} versículos totales en ${OUT_DIR}`);
}

main();
