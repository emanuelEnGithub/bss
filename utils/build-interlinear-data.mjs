/**
 * Genera los datos de interlineal (palabras hebreas/griegas) y el léxico Strong
 * para Study Suite / BBS a partir de la fuente GabeBrPierce/bible-interlinear
 * (derivada de STEPBible TAHOT/TAGNT y del léxico STEPBible TBESH/TBESG, CC BY 4.0).
 *
 * Salida:
 *   public/data/interlinear/{bookFile}_{chapter}.json  → capítulo compacto
 *       [[verse, [[original, translit, strongs, morph, gloss], ...]], ...]
 *   public/data/strongs/lexicon.json                   → léxico inglés completo (luego utils/build-strong-shards.mjs lo divide en shards)
 *
 * Uso:
 *   node utils/build-interlinear-data.mjs [--src <carpeta del repo>] [--no-lexicon]
 *
 * Si no se pasa --src, descarga el tarball master del repositorio a una carpeta temporal.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const RV_INDEX = join(ROOT, "public", "data", "rv1909", "spa", "index.json");
const OUT_INTERLINEAR = join(ROOT, "public", "data", "interlinear");
const OUT_STRONGS = join(ROOT, "public", "data", "strongs");
const REPO_TARBALL = "https://codeload.github.com/GabeBrPierce/bible-interlinear/tar.gz/refs/heads/master";

// Orden de libros USFM alineado con los archivos 01..66 de RV1909.
const USFM_CODES = [
  "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI",
  "1CH", "2CH", "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER",
  "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP",
  "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL",
  "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE",
  "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
];

function parseArgs(argv) {
  const args = { src: null, lexicon: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--src" && argv[i + 1]) args.src = argv[++i];
    else if (argv[i] === "--no-lexicon") args.lexicon = false;
  }
  return args;
}

function resolveSource(srcArg) {
  if (srcArg) {
    if (!existsSync(join(srcArg, "index.json"))) {
      throw new Error(`La carpeta --src no parece el repo bible-interlinear: ${srcArg}`);
    }
    return srcArg;
  }
  const target = join(tmpdir(), "bible-interlinear-master");
  if (existsSync(join(target, "index.json"))) return target;
  const tarPath = join(tmpdir(), "bible-interlinear-master.tar.gz");
  console.log("Descargando fuente bible-interlinear…");
  execFileSync("curl", ["-sSL", "--fail", "-o", tarPath, REPO_TARBALL], { stdio: "inherit" });
  const extractDir = join(tmpdir(), "bible-interlinear-extract");
  rmSync(extractDir, { recursive: true, force: true });
  mkdirSync(extractDir, { recursive: true });
  execFileSync("tar", ["-xzf", tarPath, "-C", extractDir], { stdio: "inherit" });
  const inner = join(extractDir, "bible-interlinear-master");
  if (!existsSync(join(inner, "index.json"))) throw new Error("No se pudo extraer la fuente");
  return inner;
}

/** Código Strong principal de un token (primero no gramatical). */
function mainStrong(strongs) {
  const codes = (String(strongs ?? "").toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  return codes.find((c) => !/^[HG]9\d{3}/.test(c)) ?? codes[0] ?? "";
}

/** Claves del léxico que pueden corresponder a un código Strong (misma lógica que src/core/interlinear.ts). */
function strongCandidates(code) {
  const m = String(code).toUpperCase().replace(/\s+/g, "").match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return [];
  const base = `${m[1]}${String(parseInt(m[2], 10)).padStart(4, "0")}`;
  return m[3]
    ? [`${base}${m[3]}`, `${base}A`, `${base}B`, base]
    : [base, `${base}G`, `${base}H`, `${base}A`, `${base}B`];
}

function buildInterlinear(srcRoot, rvBooks) {
  rmSync(OUT_INTERLINEAR, { recursive: true, force: true });
  mkdirSync(OUT_INTERLINEAR, { recursive: true });

  const coverage = { books: 0, chapters: 0, verses: 0, words: 0 };
  const tokenStrongs = new Set();
  const missingChapters = [];

  for (let i = 0; i < rvBooks.length; i++) {
    const book = rvBooks[i];
    const usfm = USFM_CODES[i];
    if (!usfm) throw new Error(`Sin código USFM para el libro ${book.file}`);
    const bookDir = join(srcRoot, usfm);
    if (!existsSync(bookDir)) {
      missingChapters.push(`${book.file}/${usfm} (libro ausente)`);
      continue;
    }

    let bookChapters = 0;
    let bookVerses = 0;
    let bookWords = 0;

    for (const chapter of book.chapters) {
      const chapterDir = join(bookDir, String(chapter));
      if (!existsSync(chapterDir)) {
        missingChapters.push(`${book.file}/${usfm} ${chapter}`);
        continue;
      }
      const verseFiles = readdirSync(chapterDir)
        .filter((f) => /^\d+\.json$/.test(f))
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

      const verses = [];
      for (const vf of verseFiles) {
        const raw = JSON.parse(readFileSync(join(chapterDir, vf), "utf8"));
        const words = (raw.words ?? []).map((w) => {
          const strongs = String(w.strongs ?? "");
          const main = mainStrong(strongs);
          if (main) tokenStrongs.add(main);
          return {
            original: String(w.original ?? ""),
            translit: String(w.translit ?? ""),
            strongs,
            gloss: String(w.gloss ?? ""),
          };
        });
        verses.push({
          verse: parseInt(raw.verse ?? vf.replace(/\.json$/, ""), 10),
          words,
        });
        bookVerses += 1;
        bookWords += words.length;
      }
      if (verses.length === 0) {
        missingChapters.push(`${book.file}/${usfm} ${chapter} (vacío)`);
        continue;
      }
      // Formato compacto plano por capítulo: [[verse, [[original, translit, strongs, morph, gloss], ...]], ...]
      const compact = verses.map((v) => [
        v.verse,
        v.words.map((w) => [w.original, w.translit, w.strongs, "", w.gloss]),
      ]);
      writeFileSync(join(OUT_INTERLINEAR, `${book.file}_${chapter}.json`), JSON.stringify(compact));
      bookChapters += 1;
    }

    coverage.books += 1;
    coverage.chapters += bookChapters;
    coverage.verses += bookVerses;
    coverage.words += bookWords;
    console.log(
      `OK ${book.file} ${usfm.padEnd(3)} ${book.bookName.padEnd(14)} ${String(bookChapters).padStart(3)} cap. ${String(bookVerses).padStart(5)} vers. ${String(bookWords).padStart(6)} palabras`
    );
  }

  return { coverage, tokenStrongs, missingChapters };
}

function buildLexicon(srcRoot) {
  const lexDir = join(srcRoot, "lexicon");
  if (!existsSync(lexDir)) throw new Error(`No existe la carpeta de léxico: ${lexDir}`);
  // Solo se reescribe lexicon.json; la subcarpeta es/ se genera con utils/build-strong-lexicon-es.mjs.
  mkdirSync(OUT_STRONGS, { recursive: true });

  const lexicon = {};
  const sources = {};
  let entries = 0;

  for (const file of readdirSync(lexDir)) {
    if (!file.endsWith(".json")) continue;
    const key = file.replace(/\.json$/, "").toUpperCase();
    if (!/^[HG]\d/.test(key)) continue;
    let raw;
    try {
      raw = JSON.parse(readFileSync(join(lexDir, file), "utf8"));
    } catch {
      continue;
    }
    const entry = {
      lemma: String(raw.word ?? ""),
      translit: String(raw.translit ?? ""),
      gloss: String(raw.gloss ?? ""),
      definition: String(raw.definition ?? ""),
      morph: String(raw.morph ?? ""),
    };
    if (raw.source) {
      entry.source = String(raw.source);
      sources[entry.source] = (sources[entry.source] ?? 0) + 1;
    }
    lexicon[key] = entry;
    entries += 1;
  }

  writeFileSync(join(OUT_STRONGS, "lexicon.json"), JSON.stringify(lexicon));
  return { entries, sources, lexicon };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const srcRoot = resolveSource(args.src);
  const rvBooks = JSON.parse(readFileSync(RV_INDEX, "utf8"));
  if (!Array.isArray(rvBooks) || rvBooks.length !== 66) {
    throw new Error(`Se esperaban 66 libros en ${RV_INDEX}`);
  }
  console.log(`Fuente: ${srcRoot}`);

  const { coverage, tokenStrongs, missingChapters } = buildInterlinear(srcRoot, rvBooks);

  let lexSize = 0;
  if (args.lexicon) {
    const lexiconInfo = buildLexicon(srcRoot);
    console.log(`\nLéxico: ${lexiconInfo.entries} entradas, fuentes: ${JSON.stringify(lexiconInfo.sources)}`);
    lexSize = statSync(join(OUT_STRONGS, "lexicon.json")).size;

    // Comprobación de cobertura: Strong principales de los tokens que existen en el léxico.
    const unmatched = [...tokenStrongs].filter(
      (code) => !strongCandidates(code).some((c) => lexiconInfo.lexicon[c])
    );
    console.log(
      `Strong principales usados en tokens: ${tokenStrongs.size}; sin definición en el léxico: ${unmatched.length}${unmatched.length ? " → " + unmatched.slice(0, 25).join(", ") : ""}`
    );
  }

  console.log(`\nCobertura: ${coverage.books} libros, ${coverage.chapters} capítulos, ${coverage.verses} versículos, ${coverage.words} palabras`);
  console.log(`Capítulos ausentes: ${missingChapters.length}${missingChapters.length ? " → " + missingChapters.slice(0, 10).join("; ") : ""}`);
  console.log(`Salida: ${OUT_INTERLINEAR} (${basename(OUT_INTERLINEAR)}) y ${OUT_STRONGS} (lexicon.json ${(lexSize / 1048576).toFixed(2)} MB)`);
}

main();
