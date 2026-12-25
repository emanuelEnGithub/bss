/**
 * Genera los datos de interlineal (palabras hebreas/griegas) y el léxico Strong
 * para Study Suite / BBS a partir de la fuente GabeBrPierce/bible-interlinear
 * (derivada de STEPBible TAHOT/TAGNT y del léxico STEPBible TBESH/TBESG, CC BY 4.0).
 *
 * Salida:
 *   public/data/interlinear/{bookFile}/{chapter}.json  → array de versículos
 *       [{ verse, ref, words: [{ original, translit, strongs, morph, gloss }] }]
 *   public/data/interlinear/index.json                 → cobertura por libro
 *   public/data/strongs/lexicon.json                   → mapa strong -> entrada de léxico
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

function isGrammaticalMarker(code) {
  return /^[HG]9\d{3}/.test(code);
}

function mainStrong(strongs) {
  const codes = (String(strongs ?? "").toUpperCase().match(/[HG]\s*\d{1,5}[A-Z]?/g) ?? []).map((c) =>
    c.replace(/\s+/g, "")
  );
  return codes.find((c) => !isGrammaticalMarker(c)) ?? codes[0] ?? "";
}

/** Candidatos de búsqueda en el léxico para un código Strong (p. ej. H7225G, G26, H776). */
function strongCandidates(code) {
  const m = String(code).toUpperCase().match(/^([HG])0*(\d+)([A-Z]?)$/);
  if (!m) return [String(code).toUpperCase()];
  const [, lang, num, suffix] = m;
  const pad = (width) => String(parseInt(num, 10)).padStart(width, "0");
  const out = new Set();
  const add = (s) => out.add(s);
  add(`${lang}${pad(5)}${suffix}`);
  add(`${lang}${num}${suffix}`);
  add(`${lang}${pad(4)}${suffix}`);
  add(`${lang}${num}`);
  add(`${lang}${pad(4)}`);
  add(`${lang}${pad(5)}`);
  if (suffix) {
    add(`${lang}${num}`);
    add(`${lang}${pad(4)}`);
  } else {
    for (const s of ["G", "A", "H", "B"]) {
      add(`${lang}${pad(4)}${s}`);
      add(`${lang}${num}${s}`);
    }
  }
  return [...out];
}

function buildInterlinear(srcRoot, rvBooks) {
  rmSync(OUT_INTERLINEAR, { recursive: true, force: true });
  mkdirSync(OUT_INTERLINEAR, { recursive: true });

  const index = { source: "GabeBrPierce/bible-interlinear (STEPBible TAHOT/TAGNT, CC BY 4.0)", books: [] };
  const tokenStrongs = new Set();
  let totalChapters = 0;
  let totalVerses = 0;
  let totalWords = 0;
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

    const outBookDir = join(OUT_INTERLINEAR, book.file);
    mkdirSync(outBookDir, { recursive: true });

    let bookVerses = 0;
    let bookWords = 0;
    let bookChapters = 0;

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
          const token = {
            original: String(w.original ?? ""),
            translit: String(w.translit ?? ""),
            strongs: String(w.strongs ?? ""),
            morph: String(w.morph ?? ""),
            gloss: String(w.gloss ?? ""),
          };
          const main = mainStrong(token.strongs);
          if (main) tokenStrongs.add(main);
          return token;
        });
        verses.push({
          verse: parseInt(raw.verse ?? vf.replace(/\.json$/, ""), 10),
          ref: String(raw.ref ?? ""),
          words,
        });
        bookVerses += 1;
        bookWords += words.length;
      }
      if (verses.length === 0) {
        missingChapters.push(`${book.file}/${usfm} ${chapter} (vacío)`);
        continue;
      }
      writeFileSync(join(outBookDir, `${chapter}.json`), JSON.stringify(verses));
      bookChapters += 1;
    }

    totalChapters += bookChapters;
    totalVerses += bookVerses;
    totalWords += bookWords;
    index.books.push({
      book: book.file,
      usfm,
      chapters: bookChapters,
      verses: bookVerses,
      words: bookWords,
    });
    console.log(
      `OK ${book.file} ${usfm.padEnd(3)} ${book.bookName.padEnd(14)} ${String(bookChapters).padStart(3)} cap. ${String(bookVerses).padStart(5)} vers. ${String(bookWords).padStart(6)} palabras`
    );
  }

  index.coverage = {
    books: index.books.length,
    chapters: totalChapters,
    verses: totalVerses,
    words: totalWords,
  };
  writeFileSync(join(OUT_INTERLINEAR, "index.json"), JSON.stringify(index));
  return { index, tokenStrongs, missingChapters };
}

function buildLexicon(srcRoot) {
  const lexDir = join(srcRoot, "lexicon");
  if (!existsSync(lexDir)) throw new Error(`No existe la carpeta de léxico: ${lexDir}`);
  rmSync(OUT_STRONGS, { recursive: true, force: true });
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
      testament: String(raw.testament ?? ""),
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

  const { index, tokenStrongs, missingChapters } = buildInterlinear(srcRoot, rvBooks);

  let lexiconInfo = null;
  if (args.lexicon) {
    lexiconInfo = buildLexicon(srcRoot);
    console.log(`\nLéxico: ${lexiconInfo.entries} entradas, fuentes: ${JSON.stringify(lexiconInfo.sources)}`);

    // Comprobación de cobertura: Strong principales de los tokens que existen en el léxico.
    const lexicon = lexiconInfo.lexicon;
    const unmatched = [];
    for (const code of tokenStrongs) {
      if (!strongCandidates(code).some((c) => lexicon[c])) unmatched.push(code);
    }
    console.log(
      `Strong principales usados en tokens: ${tokenStrongs.size}; sin definición en el léxico: ${unmatched.length}${unmatched.length ? " → " + unmatched.slice(0, 25).join(", ") : ""}`
    );
  }

  const lexSize = lexiconInfo ? statSync(join(OUT_STRONGS, "lexicon.json")).size : 0;
  console.log(`\nCobertura: ${index.coverage.books} libros, ${index.coverage.chapters} capítulos, ${index.coverage.verses} versículos, ${index.coverage.words} palabras`);
  console.log(`Capítulos ausentes: ${missingChapters.length}${missingChapters.length ? " → " + missingChapters.slice(0, 10).join("; ") : ""}`);
  console.log(`Salida: ${OUT_INTERLINEAR} (${basename(OUT_INTERLINEAR)}) y ${OUT_STRONGS} (lexicon.json ${(lexSize / 1048576).toFixed(2)} MB)`);
}

main();
