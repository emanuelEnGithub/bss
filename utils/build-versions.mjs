// Pipeline de versiones open source en español.
// Uso: node utils/build-versions.mjs
// Entrada: utils/es/{rv1865,oso1569,vbl,blm,bes}.json (formato { books: [{ name, chapters: [{ chapter, verses: [{ verse, text }] }] }] })
// Salida:
//   public/data/versions/manifest.json
//   public/data/versions/<id>/index.json          (libros y capítulos disponibles + faltantes)
//   public/data/versions/<id>/<file>_<chapter>.json.gz  (segmentos listos para la app)
// La RV1909 no se regenera aquí: usa public/data/rv1909/ y se declara en el manifiesto.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";

const root = process.cwd();
const ES_DIR = path.join(root, "utils", "es");
const OUT_DIR = path.join(root, "public", "data", "versions");
const RV1909_INDEX = path.join(root, "public", "data", "rv1909", "spa", "index.json");

const MANIFEST = [
  { id: "rv1909", name: "Reina-Valera 1909", shortName: "RV1909", year: "1909", license: "Dominio público", complexity: "compleja" },
  { id: "rv1865", name: "Reina-Valera 1865", shortName: "RV1865", year: "1865", license: "Dominio público", complexity: "compleja" },
  { id: "oso1569", name: "Biblia del Oso 1569", shortName: "Oso1569", year: "1569", license: "CC0 / Dominio público", complexity: "compleja" },
  { id: "vbl", name: "Versión Biblia Libre", shortName: "VBL", year: "2018", license: "CC BY-SA 4.0", complexity: "comun" },
  { id: "blm", name: "Santa Biblia libre para el mundo (borrador)", shortName: "BLM", year: "2024", license: "Dominio público (CC0)", complexity: "comun" },
  { id: "bes", name: "La Biblia en Español Sencillo", shortName: "BES", year: "2018/2026", license: "CC BY 4.0", complexity: "simple" },
];

const pad3 = (n) => String(n).padStart(3, "0");
const makeId = (file, chapter, verse) => `100${file}${pad3(chapter)}${pad3(verse)}`;

function cleanText(raw) {
  return String(raw ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\{[^}]*\}\s*/g, "")
    .replace(/^\s*\d+\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Esquema canónico 01–66 en español (desde el índice de la RV1909).
const canonical = JSON.parse(readFileSync(RV1909_INDEX, "utf8").replace(/^\uFEFF/, ""));
const bookNames = canonical.map((b) => ({ file: b.file, bookName: b.bookName }));
if (bookNames.length !== 66) throw new Error(`Índice canónico con ${bookNames.length} libros (se esperaban 66)`);

// Nombres ingleses de los archivos fuente en el orden canónico (los 5 usan la misma lista).
const englishOrder = JSON.parse(readFileSync(path.join(ES_DIR, "rv1865.json"), "utf8")).books.map((b) => b.name);
if (englishOrder.length !== 66) throw new Error(`Lista inglesa con ${englishOrder.length} libros (se esperaban 66)`);
const englishToFile = new Map(englishOrder.map((name, i) => [name, bookNames[i].file]));

const report = [];

for (const meta of MANIFEST) {
  if (meta.id === "rv1909") continue;
  const srcPath = path.join(ES_DIR, `${meta.id}.json`);
  if (!existsSync(srcPath)) throw new Error(`Falta ${srcPath}`);
  const data = JSON.parse(readFileSync(srcPath, "utf8"));
  const outDir = path.join(OUT_DIR, meta.id);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const books = [];
  const presentFiles = new Set();
  let verseCount = 0;
  let chapterCount = 0;

  for (const book of data.books || []) {
    const file = englishToFile.get(book.name);
    if (!file) throw new Error(`Libro desconocido en ${meta.id}: ${book.name}`);
    const { bookName } = bookNames.find((b) => b.file === file);
    presentFiles.add(file);
    const chapters = [];
    for (const ch of book.chapters || []) {
      const chapterNum = Number(ch.chapter);
      const segments = (ch.verses || [])
        .map((v) => {
          const number = Number(v.verse);
          return {
            id: makeId(file, chapterNum, number),
            ref: `${bookName} ${chapterNum}:${number}`,
            text: cleanText(v.text),
            order: number,
            number,
          };
        })
        .filter((s) => Number.isFinite(s.number))
        .sort((a, b) => a.number - b.number);
      if (segments.length === 0) continue;
      chapters.push(chapterNum);
      chapterCount += 1;
      verseCount += segments.length;
      const gz = gzipSync(Buffer.from(JSON.stringify(segments), "utf8"), { level: 9, mtime: 0 });
      writeFileSync(path.join(outDir, `${file}_${chapterNum}.json.gz`), gz);
    }
    chapters.sort((a, b) => a - b);
    books.push({ file, bookName, chapters });
  }

  books.sort((a, b) => a.file.localeCompare(b.file));
  const missing = bookNames.filter((b) => !presentFiles.has(b.file)).map((b) => b.file);
  writeFileSync(path.join(outDir, "index.json"), JSON.stringify({ id: meta.id, books, missing }, null, 2));
  report.push(`${meta.id}: ${books.length} libros, ${chapterCount} capítulos, ${verseCount} versículos, faltan [${missing.join(", ")}]`);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(MANIFEST, null, 2));
console.log(report.join("\n"));
console.log("manifest.json escrito con", MANIFEST.length, "versiones");
