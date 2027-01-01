/**
 * Genera el índice de búsqueda del buscador bíblico para las 6 versiones de BSS.
 *
 * Fuentes (catálogos existentes, sin duplicarlos):
 *   - RV1909: public/data/rv1909/spa/index.json + chapters/{book}_{chapter}.json
 *   - Resto:  public/data/versions/manifest.json + {id}/{book}/{chapter}.json
 *
 * Salida por versión en public/data/search/{versionId}/:
 *   inv/{prefijo}.json       token normalizado -> [id canónico BBCCCVVV]
 *   verses/{libro}.json      [[id, ref, chapter, number, text], ...]
 *   meta.json                { versionId, books, verses, tokens }
 * Además:
 *   public/data/search/lexicon.json  [[display, normalizado, frecuencia], ...]
 *   public/data/search/manifest.json { schemaVersion, versions, lexicon }
 *
 * Normalización idéntica a src/core/search/text.ts: minúsculas, sin diacríticos,
 * espacios colapsados; tokens = [a-z0-9]+. El id canónico es numérico de 8 cifras:
 * libro(2) + capítulo(3) + versículo(3).
 *
 * Uso: node utils/build-search-index-v2.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const OUT = join(ROOT, "public", "data", "search");
const RV1909_DIR = join(ROOT, "public", "data", "rv1909", "spa");
const VERSIONS_DIR = join(ROOT, "public", "data", "versions");

function cleanContent(raw) {
  let text = String(raw ?? "");
  text = text.replace(/<[^>]*>/g, "");
  text = text.replace(/&nbsp;/g, " ");
  text = text.replace(/\{[^}]*\}\s*/g, "");
  text = text.replace(/^\s*\d+\s+/, "");
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

function normalize(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(normText) {
  return normText.match(/[a-z0-9]+/g) ?? [];
}

function invPrefix(token) {
  const p = token.slice(0, 2);
  return /^[a-z0-9]{2}$/.test(p) ? p : "__";
}

function canonicalId(bookFile, chapter, verse) {
  return Number(String(bookFile).padStart(2, "0") + String(chapter).padStart(3, "0") + String(verse).padStart(3, "0"));
}

function loadVersions() {
  const manifest = JSON.parse(readFileSync(join(VERSIONS_DIR, "manifest.json"), "utf8"));
  // RV1909 se deriva de su índice propio.
  const rvIndex = JSON.parse(readFileSync(join(RV1909_DIR, "index.json"), "utf8"));
  const versions = [
    {
      id: "rv1909",
      books: rvIndex.map((b) => ({ file: b.file, name: b.bookName, chapters: b.chapters })),
      kind: "rv1909",
    },
  ];
  for (const v of manifest.versions || []) {
    versions.push({
      id: v.id,
      books: (v.books || []).map((b) => ({ file: b.file, name: b.name, chapters: b.chapters })),
      kind: "versions",
    });
  }
  return versions;
}

function readSegments(version, bookFile, chapter) {
  if (version.kind === "rv1909") {
    const file = join(RV1909_DIR, "chapters", `${bookFile}_${chapter}.json`);
    if (!existsSync(file)) return [];
    const segs = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(segs) ? segs : [];
  }
  const file = join(VERSIONS_DIR, version.id, bookFile, `${chapter}.json`);
  if (!existsSync(file)) return [];
  try {
    const segs = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(segs) ? segs : [];
  } catch {
    return [];
  }
}

function main() {
  const versions = loadVersions();
  if (existsSync(OUT)) rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  /** normalizado -> { display -> count } agregado de todas las versiones */
  const lexicon = new Map();
  const versionMeta = [];
  let totalBytes = 0;

  for (const version of versions) {
    const dir = join(OUT, version.id);
    const invDir = join(dir, "inv");
    const versesDir = join(dir, "verses");
    mkdirSync(invDir, { recursive: true });
    mkdirSync(versesDir, { recursive: true });

    /** token -> Set<id> */
    const inv = new Map();
    /** id -> row */
    let verseCount = 0;
    let tokenCount = 0;

    for (const book of version.books) {
      const rows = [];
      for (const chapter of book.chapters) {
        const segs = readSegments(version, book.file, chapter);
        for (const seg of segs) {
          const number = Number(seg.number);
          if (!Number.isFinite(number) || number < 1) continue;
          const text = cleanContent(seg.text);
          const ref = String(seg.ref || `${book.name} ${chapter}:${number}`);
          const id = canonicalId(book.file, chapter, number);
          rows.push([id, ref, chapter, number, text]);
          verseCount += 1;
          const tokens = tokenize(normalize(text));
          const seen = new Set();
          for (const token of tokens) {
            if (!seen.has(token)) {
              seen.add(token);
              let set = inv.get(token);
              if (!set) {
                set = new Set();
                inv.set(token, set);
              }
              set.add(id);
            }
          }
          // Formas de superficie para sugerencias (una pasada por versículo).
          for (const word of text.match(/[\p{L}\p{N}]+/gu) || []) {
            const token = normalize(word);
            if (!token) continue;
            let forms = lexicon.get(token);
            if (!forms) {
              forms = new Map();
              lexicon.set(token, forms);
            }
            forms.set(word, (forms.get(word) || 0) + 1);
          }
        }
      }
      rows.sort((a, b) => a[0] - b[0]);
      writeFileSync(join(versesDir, `${book.file}.json`), JSON.stringify(rows));
    }

    /** prefix -> Map<token, number[]> */
    const buckets = new Map();
    for (const [token, ids] of inv) {
      const prefix = invPrefix(token);
      let bucket = buckets.get(prefix);
      if (!bucket) {
        bucket = new Map();
        buckets.set(prefix, bucket);
      }
      bucket.set(token, [...ids].sort((a, b) => a - b));
      tokenCount += 1;
    }
    let invBytes = 0;
    for (const prefix of [...buckets.keys()].sort()) {
      const obj = {};
      const bucket = buckets.get(prefix);
      for (const token of [...bucket.keys()].sort()) obj[token] = bucket.get(token);
      const file = join(invDir, `${prefix}.json`);
      writeFileSync(file, JSON.stringify(obj));
      invBytes += statSync(file).size;
    }
    let versesBytes = 0;
    for (const f of readdirSync(versesDir)) versesBytes += statSync(join(versesDir, f)).size;
    totalBytes += invBytes + versesBytes;
    versionMeta.push({
      id: version.id,
      books: version.books.length,
      verses: verseCount,
      tokens: tokenCount,
      invShards: buckets.size,
      bytes: invBytes + versesBytes,
    });
    console.log(
      `OK ${version.id}: ${verseCount} versículos, ${tokenCount} tokens únicos, ${buckets.size} shards, ${(
        (invBytes + versesBytes) / 1048576
      ).toFixed(2)} MB`
    );
  }

  // Léxico de sugerencias: forma más frecuente con acentos + frecuencia total.
  const lexiconRows = [];
  for (const [norm, forms] of lexicon) {
    let best = norm;
    let bestCount = -1;
    let total = 0;
    for (const [surface, count] of forms) {
      total += count;
      if (count > bestCount || (count === bestCount && surface < best)) {
        best = surface;
        bestCount = count;
      }
    }
    if (norm.length < 2 || /^\d+$/.test(norm)) continue;
    lexiconRows.push([best, norm, total]);
  }
  lexiconRows.sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]));
  writeFileSync(join(OUT, "lexicon.json"), JSON.stringify(lexiconRows));

  const manifest = {
    schemaVersion: 1,
    generated: "determinista",
    versions: versionMeta,
    lexicon: { count: lexiconRows.length, bytes: statSync(join(OUT, "lexicon.json")).size },
    totalBytes,
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(
    `Total índice: ${(totalBytes / 1048576).toFixed(2)} MB · léxico sugerencias: ${lexiconRows.length} términos (${(
      manifest.lexicon.bytes / 1048576
    ).toFixed(2)} MB)`
  );
}

main();
