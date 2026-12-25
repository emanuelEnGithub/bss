/**
 * Genera el índice de búsqueda léxico RV1909 con índice invertido (sin duplicar `norm`).
 *
 * Lee public/data/rv1909/spa/json/XX.content.json (66 libros) y escribe:
 *   public/data/rv1909/search/inv/{prefix}.json   mapa palabra normalizada → [ids de versículos]
 *   public/data/rv1909/search/verses/{bookFile}.json  [[id, ref, chapter, number, text], ...]
 *
 * Búsquedas:
 *   - Una palabra: lookup directo en la posting list de su prefijo (ms).
 *   - Frase (varias palabras): se elige la posting list más corta, se cruza con las demás
 *     y se verifica que la frase normalizada aparezca en el texto normalizado del candidato.
 *
 * Normalización (idéntica a src/core/search/text.ts): minúsculas, sin diacríticos,
 * espacios colapsados; tokens = [a-z0-9]+. Los ids de versículo son numéricos:
 * "100" + libro(2) + capítulo(3) + versículo(3), p. ej. 10001001001.
 *
 * Uso: node utils/build-search-index.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const SRC_DIR = join(ROOT, "public", "data", "rv1909", "spa");
const OUT_DIR = join(ROOT, "public", "data", "rv1909", "search");
const INV_DIR = join(OUT_DIR, "inv");
const VERSES_DIR = join(OUT_DIR, "verses");
const META_PATH = join(SRC_DIR, "metadata.json");

function cleanContent(raw) {
  let text = String(raw ?? "");
  text = text.replace(/<[^>]*>/g, ""); // quitar etiquetas HTML
  text = text.replace(/&nbsp;/g, " "); // quitar &nbsp;
  text = text.replace(/\{[^}]*\}\s*/g, ""); // quitar marcadores ^{...}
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

function tokenize(normText) {
  return normText.match(/[a-z0-9]+/g) ?? [];
}

function invPrefix(token) {
  return token.slice(0, 2);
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
  if (files.length !== 66) throw new Error(`Se esperaban 66 libros, se encontraron ${files.length}`);

  // Limpia el índice anterior (incluye los antiguos XX.json con `norm`).
  if (existsSync(OUT_DIR)) rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(INV_DIR, { recursive: true });
  mkdirSync(VERSES_DIR, { recursive: true });

  /** prefix → Map<token, number[]> */
  const inv = new Map();
  let totalVerses = 0;
  let totalPostings = 0;

  for (const { num, file } of files) {
    const bookFile = String(num).padStart(2, "0");
    const verses = JSON.parse(readFileSync(join(SRC_DIR, file), "utf8"));
    if (!Array.isArray(verses)) throw new Error(`${file} no es un array`);

    const rows = [];
    for (const v of verses) {
      const { chapter, verse: number } = parseRef(v.title);
      const text = cleanContent(v.content);
      const rawId = String(v.content_id || v.index_reference || "").replace(/\D/g, "");
      if (!rawId) throw new Error(`${file}: versículo sin id numérico (${v.title})`);
      const id = Number(rawId);
      rows.push([id, v.title || "", chapter, number, text]);
      totalVerses += 1;

      const tokens = new Set(tokenize(normalize(text)));
      for (const token of tokens) {
        const prefix = invPrefix(token);
        let bucket = inv.get(prefix);
        if (!bucket) {
          bucket = new Map();
          inv.set(prefix, bucket);
        }
        let list = bucket.get(token);
        if (!list) {
          list = [];
          bucket.set(token, list);
        }
        list.push(id);
        totalPostings += 1;
      }
    }
    writeFileSync(join(VERSES_DIR, `${bookFile}.json`), JSON.stringify(rows));
    console.log(`OK ${bookFile}.json (${rows.length} versículos)`);
  }

  let invBytes = 0;
  let invFiles = 0;
  for (const [prefix, bucket] of [...inv.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const obj = {};
    for (const [token, ids] of [...bucket.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      ids.sort((a, b) => a - b);
      obj[token] = ids;
    }
    const outPath = join(INV_DIR, `${prefix}.json`);
    writeFileSync(outPath, JSON.stringify(obj));
    invBytes += statSync(outPath).size;
    invFiles += 1;
  }

  let versesBytes = 0;
  for (const f of readdirSync(VERSES_DIR)) versesBytes += statSync(join(VERSES_DIR, f)).size;

  const totalBytes = invBytes + versesBytes;
  console.log(
    `\nÍndice invertido: ${invFiles} shards (${(invBytes / 1048576).toFixed(2)} MB), ${inv.size} prefijos`
  );
  console.log(`Versículos compactos: 66 archivos (${(versesBytes / 1048576).toFixed(2)} MB)`);
  console.log(
    `Total: ${(totalBytes / 1048576).toFixed(2)} MB, ${totalVerses} versículos, ${totalPostings} postings (palabra↔versículo únicos)`
  );
}

main();
