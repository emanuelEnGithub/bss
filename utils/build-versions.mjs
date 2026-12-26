#!/usr/bin/env node
/**
 * Genera public/data/versions/{versionId}/{libro}/{capitulo}.json
 * y public/data/versions/manifest.json a partir de las fuentes en utils/src/.
 *
 * Formato de salida: Segment[] = [{ id, ref, text, order, number }] (igual que RV1909).
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "utils/src");
const OUT = path.join(ROOT, "public/data/versions");

const BOOKS = [
  [1, "GEN", "Génesis"], [2, "EXO", "Éxodo"], [3, "LEV", "Levítico"],
  [4, "NUM", "Números"], [5, "DEU", "Deuteronomio"], [6, "JOS", "Josué"],
  [7, "JDG", "Jueces"], [8, "RUT", "Rut"], [9, "1SA", "1 Samuel"],
  [10, "2SA", "2 Samuel"], [11, "1KI", "1 Reyes"], [12, "2KI", "2 Reyes"],
  [13, "1CH", "1 Crónicas"], [14, "2CH", "2 Crónicas"], [15, "EZR", "Esdras"],
  [16, "NEH", "Nehemías"], [17, "EST", "Ester"], [18, "JOB", "Job"],
  [19, "PSA", "Salmos"], [20, "PRO", "Proverbios"], [21, "ECC", "Eclesiastés"],
  [22, "SNG", "Cantares"], [23, "ISA", "Isaías"], [24, "JER", "Jeremías"],
  [25, "LAM", "Lamentaciones"], [26, "EZK", "Ezequiel"], [27, "DAN", "Daniel"],
  [28, "HOS", "Oseas"], [29, "JOL", "Joel"], [30, "AMO", "Amós"],
  [31, "OBA", "Abdías"], [32, "JON", "Jonás"], [33, "MIC", "Miqueas"],
  [34, "NAM", "Nahúm"], [35, "HAB", "Habacuc"], [36, "ZEP", "Sofonías"],
  [37, "HAG", "Hageo"], [38, "ZEC", "Zacarías"], [39, "MAL", "Malaquías"],
  [40, "MAT", "Mateo"], [41, "MRK", "Marcos"], [42, "LUK", "Lucas"],
  [43, "JHN", "Juan"], [44, "ACT", "Hechos"], [45, "ROM", "Romanos"],
  [46, "1CO", "1 Corintios"], [47, "2CO", "2 Corintios"], [48, "GAL", "Gálatas"],
  [49, "EPH", "Efesios"], [50, "PHP", "Filipenses"], [51, "COL", "Colosenses"],
  [52, "1TH", "1 Tesalonicenses"], [53, "2TH", "2 Tesalonicenses"],
  [54, "1TI", "1 Timoteo"], [55, "2TI", "2 Timoteo"], [56, "TIT", "Tito"],
  [57, "PHM", "Filemón"], [58, "HEB", "Hebreos"], [59, "JAS", "Santiago"],
  [60, "1PE", "1 Pedro"], [61, "2PE", "2 Pedro"], [62, "1JN", "1 Juan"],
  [63, "2JN", "2 Juan"], [64, "3JN", "3 Juan"], [65, "JUD", "Judas"],
  [66, "REV", "Apocalipsis"],
];

const BOOK_NUM = new Map(BOOKS.map(([n, code, name]) => [code, n]));
const BOOK_NAME = new Map(BOOKS.map(([n, , name]) => [n, name]));

// Nombres en inglés tal como los usa el JSON de RV1865 (scrollmapper).
const EN_TO_NUM = {
  Genesis: 1, Exodus: 2, Leviticus: 3, Numbers: 4, Deuteronomy: 5, Joshua: 6,
  Judges: 7, Ruth: 8, "1 Samuel": 9, "2 Samuel": 10, "1 Kings": 11, "2 Kings": 12,
  "1 Chronicles": 13, "2 Chronicles": 14, Ezra: 15, Nehemiah: 16, Esther: 17,
  Job: 18, Psalms: 19, Proverbs: 20, Ecclesiastes: 21,
  "Song of Solomon": 22, "Song of Songs": 22, Isaiah: 23, Jeremiah: 24,
  Lamentations: 25, Ezekiel: 26, Daniel: 27, Hosea: 28, Joel: 29, Amos: 30,
  Obadiah: 31, Jonah: 32, Micah: 33, Nahum: 34, Habakkuk: 35, Zephaniah: 36,
  Haggai: 37, Zechariah: 38, Malachi: 39, Matthew: 40, Mark: 41, Luke: 42,
  John: 43, Acts: 44, Romans: 45, "1 Corinthians": 46, "2 Corinthians": 47,
  Galatians: 48, Ephesians: 49, Philippians: 50, Colossians: 51,
  "1 Thessalonians": 52, "2 Thessalonians": 53, "1 Timothy": 54,
  "2 Timothy": 55, Titus: 56, Philemon: 57, Hebrews: 58, James: 59,
  "1 Peter": 60, "2 Peter": 61, "1 John": 62, "2 John": 63, "3 John": 64,
  Jude: 65, Revelation: 66,
};

const pad = (n) => String(n).padStart(2, "0");

/** Limpia marcadores USFM de un verso. */
function stripUsfm(raw) {
  let text = String(raw ?? "");
  // marcadores escapados (USFM 3: \\+w ... \\+w*) → marcador normal
  text = text.replace(/\\\+/g, "\\");
  // notas al pie, referencias cruzadas y figuras
  text = text.replace(/\\f(?:\s|\|)[\s\S]*?\\f\*/g, " ");
  text = text.replace(/\\x(?:\s|\|)[\s\S]*?\\x\*/g, " ");
  text = text.replace(/\\fig(?:\s|\|)[\s\S]*?\\fig\*/g, " ");
  // palabras con atributos Strong/morfología
  text = text.replace(/\\w ([^|\\]*)(?:\|[^\\]*)?\\w\*/g, "$1");
  // cualquier otro marcador (incluye cierre \xx*)
  text = text.replace(/\\[a-z0-9]+\*?/g, " ");
  // número/letra inicial de versículo si quedó pegado
  text = text.replace(/^\s*\d+[a-z]?\s+/, "");
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

/** Convierte un .usfm en Map<capítulo, Map<versículo, texto>>. */
function parseUsfm(file) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const chapters = new Map();
  let chapter = 0;
  let verse = 0;
  const push = (t) => {
    if (!chapter || !verse || !t) return;
    const map = chapters.get(chapter) ?? new Map();
    const prev = map.get(verse) ?? "";
    map.set(verse, prev ? `${prev} ${t}` : t);
    chapters.set(chapter, map);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cm = trimmed.match(/^\\c\s+(\d+)/);
    if (cm) {
      chapter = parseInt(cm[1], 10);
      verse = 0;
      continue;
    }
    const vm = trimmed.match(/^\\v\s+(\d+)[^\s]*\s*([\s\S]*)$/);
    if (vm) {
      verse = parseInt(vm[1], 10);
      push(stripUsfm(vm[2]));
      continue;
    }
    if (/^\\[vcp]/.test(trimmed)) continue; // \vp \va \ca
    if (/^\\(id|ide|rem|h|toc[123]|mt[1234]?|is[123]?|ip|imt[1234]?|cl|cp|d|sp|sr|r|s[1234]?|ms[1234]?|mr|qa|qc|qm[123]?|pi[1234]?|m|mi|nb|b|li[1234]?|lf|lim[1234]?|sts|tr|th[1234]?|tc[1234]?|tcr|thr|wa|wg|wh|wj|nd|ord|add|bk|dc|k|lit|no|pn|qt|sig|sls|tl|w|xt|ef|ex|fr|ft|fk|fl|fq|fqa|fv|fdc|fm|periph|usfm|z\w+)\b/.test(trimmed)) {
      // marcador de párrafo/sección: corta el verso actual
      if (/^\\(b|s[1234]?|ms[1234]?|d|sp|p|q[123]?|m|pi[1234]?|li[1234]?|nb|cl|cp)\b/.test(trimmed)) {
        verse = 0;
      }
      continue;
    }
    if (verse) push(stripUsfm(trimmed));
  }
  return chapters;
}

function writeVersion(id, bookMap, meta) {
  const dir = path.join(OUT, id);
  fs.rmSync(dir, { recursive: true, force: true });
  const books = [];
  for (const bookNum of Array.from(bookMap.keys()).sort((a, b) => a - b)) {
    const chapters = bookMap.get(bookNum);
    const file = pad(bookNum);
    fs.mkdirSync(path.join(dir, file), { recursive: true });
    const chapterNums = Array.from(chapters.keys()).sort((a, b) => a - b);
    for (const ch of chapterNums) {
      const map = chapters.get(ch);
      const segments = Array.from(map.keys())
        .sort((a, b) => a - b)
        .map((v) => ({
          id: `${id}-${pad(bookNum)}-${ch}-${v}`,
          ref: `${BOOK_NAME.get(bookNum)} ${ch}:${v}`,
          text: map.get(v),
          order: v,
          number: v,
        }))
        .filter((s) => s.text);
      if (segments.length) {
        fs.writeFileSync(
          path.join(dir, file, `${ch}.json`),
          JSON.stringify(segments)
        );
      }
    }
    books.push({ file, name: BOOK_NAME.get(bookNum), chapters: chapterNums });
  }
  const entry = { ...meta, id, books };
  console.log(
    `${id}: ${books.length} libros, ${books.reduce((a, b) => a + b.chapters.length, 0)} capítulos`
  );
  return entry;
}

function fromUsfm(zipId) {
  const dir = path.join(SRC, zipId);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".usfm"));
  const bookMap = new Map();
  for (const f of files) {
    const code = f.replace(/^\d+-/, "").replace(new RegExp(`${zipId}\\.usfm$`), "");
    const bookNum = BOOK_NUM.get(code);
    if (!bookNum) continue; // excluye deuterocanónicos y front matter
    bookMap.set(bookNum, parseUsfm(path.join(dir, f)));
  }
  return bookMap;
}

function fromScrollmapper(file) {
  const data = JSON.parse(fs.readFileSync(path.join(SRC, file), "utf8"));
  const bookMap = new Map();
  for (const book of data.books) {
    const key = String(book.name)
      .replace(/^III /, "3 ")
      .replace(/^II /, "2 ")
      .replace(/^I /, "1 ")
      .replace(/^Revelation of John$/, "Revelation");
    const bookNum = EN_TO_NUM[key];
    if (!bookNum) {
      console.warn(`  aviso: libro no mapeado "${book.name}"`);
      continue;
    }
    const chapters = new Map();
    for (const ch of book.chapters) {
      const map = new Map();
      for (const v of ch.verses) {
        const text = stripUsfm(v.text);
        if (text) map.set(Number(v.verse), text);
      }
      chapters.set(Number(ch.chapter), map);
    }
    bookMap.set(bookNum, chapters);
  }
  return bookMap;
}

function fromFlatJson(file, bookKey) {
  const data = JSON.parse(fs.readFileSync(path.join(SRC, file), "utf8"));
  const bookMap = new Map();
  for (const v of data.verses) {
    const bookNum = typeof bookKey === "function" ? bookKey(v) : Number(v.book);
    if (!bookNum) continue;
    if (!bookMap.has(bookNum)) bookMap.set(bookNum, new Map());
    const chapters = bookMap.get(bookNum);
    if (!chapters.has(v.chapter)) chapters.set(v.chapter, new Map());
    const map = chapters.get(v.chapter);
    const prev = map.get(v.verse) ?? "";
    map.set(v.verse, prev ? `${prev} ${v.text}` : v.text.trim());
  }
  return bookMap;
}

const manifest = [];

manifest.push(
  writeVersion("rv1865", fromScrollmapper("SpaRV1865.json"), {
    name: "Reina-Valera 1865",
    shortName: "RV1865",
    year: 1865,
    license: "Dominio público (edición digital 2018, CC0)",
    complexity: "compleja",
    source: "https://github.com/scrollmapper/bible_databases (módulo SpaRV1865 de CrossWire)",
  })
);

manifest.push(
  writeVersion("oso1569", fromFlatJson("psdann-1569.json"), {
    name: "Biblia del Oso 1569",
    shortName: "Oso1569",
    year: 1569,
    license: "Dominio público",
    complexity: "compleja",
    source: "https://github.com/psdann/biblias-espanol-json (Spanish1569Bible.json)",
  })
);

manifest.push(
  writeVersion("vbl", fromUsfm("spavbl"), {
    name: "Versión Biblia Libre",
    shortName: "VBL",
    year: 2018,
    license: "CC BY-SA 4.0",
    complexity: "comun",
    source: "https://ebible.org/spavbl/",
  })
);

manifest.push(
  writeVersion("blm", fromUsfm("spablm"), {
    name: "Santa Biblia Libre para el Mundo",
    shortName: "BLM",
    year: 2022,
    license: "Dominio público",
    complexity: "comun",
    source: "https://ebible.org/spablm/",
  })
);

manifest.push(
  writeVersion("bes", fromUsfm("spabes"), {
    name: "La Biblia en Español Sencillo",
    shortName: "BES",
    year: 2018,
    license: "Dominio público",
    complexity: "simple",
    source: "https://ebible.org/spabes/",
  })
);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(
  path.join(OUT, "manifest.json"),
  JSON.stringify({ generated: new Date().toISOString().slice(0, 10), versions: manifest }, null, 2)
);
console.log("manifest.json escrito");
