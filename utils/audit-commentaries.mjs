// Auditoría de comentarios históricos (solo lectura).
// Uso: node utils/audit-commentaries.mjs
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(__dirname, "..");
export const COMMENTARIES_DIR = "public/data/commentaries";
export const REPORT_PATH = "utils/reports/comments-audit.json";

export const VALID_ERAS = new Set([
  "patristic",
  "medieval",
  "reformation",
  "enlightenment",
  "modern",
  "contemporary",
]);

export function normalizeText(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function hashText(s) {
  return crypto.createHash("sha1").update(s).digest("hex");
}

// Marcadores de sección de obra (heurística fuerte).
export const SECTION_MARKER_REGEXES = [
  /The Hexaemeron · /g,
  /Commentary · /g,
  /\bHomily [IVX]+\b/g,
  /\bBook [IVX]+\b/g,
  /\bChapter [0-9]+\b/g,
  /\bSection [0-9]+\b/g,
  /\bNarrative [0-9]+\b/g,
];

// Autores canónicos conocidos (apellidos/nombres únicos para detectar mezclas).
export const KNOWN_AUTHORS = [
  "Henry",
  "Clarke",
  "Haydock",
  "Lapide",
  "Calvino",
  "Wesley",
  "Barnes",
  "Keil",
  "Delitzsch",
  "Scofield",
  "Aquino",
  "Crisóstomo",
  "Agustín",
  "Spurgeon",
  "Ryle",
  "Westcott",
  "Bengel",
  "Bridges",
  "Cirilo",
  "Godet",
  "Hodge",
  "Beza",
  "Fausset",
  "Jamieson",
  "Rossetti",
  "Gregorio",
  "Lutero",
  "Orígenes",
  "Bernardo",
  "Basilio",
  "Scío",
  "Belarmino",
];

const KNOWN_AUTHOR_RE = new RegExp(
  `(?<![\\p{L}])(?:${KNOWN_AUTHORS.join("|")})(?![\\p{L}])`,
  "giu"
);

export function countSectionMarkers(text) {
  let count = 0;
  const matched = [];
  for (const re of SECTION_MARKER_REGEXES) {
    re.lastIndex = 0;
    const m = String(text).match(re);
    if (m) {
      count += m.length;
      matched.push(...m);
    }
  }
  return { count, matched };
}

export function countSeparators(text) {
  const m = String(text).match(/(^|\n)\s*(?:---|\*\*\*)\s*(?=\n|$)/g);
  return m ? m.length : 0;
}

export function countMarkdownHeaders(text) {
  const m = String(text).match(/^#{1,3} /gm);
  return m ? m.length : 0;
}

export function knownAuthorsInText(text) {
  const set = new Set();
  KNOWN_AUTHOR_RE.lastIndex = 0;
  let m;
  while ((m = KNOWN_AUTHOR_RE.exec(text)) !== null) {
    // normaliza a la forma canónica
    const found = m[0];
    const key = KNOWN_AUTHORS.find((n) => n.toLowerCase() === found.toLowerCase());
    if (key) set.add(key);
  }
  return [...set];
}

// Devuelve { mixed: boolean, reasons: string[] } usando SOLO las heurísticas fuertes.
export function detectMixedText(text) {
  const s = String(text ?? "");
  const reasons = [];
  const section = countSectionMarkers(s);
  if (section.count >= 2) reasons.push(`section-markers:${section.count}`);
  const seps = countSeparators(s);
  if (seps >= 2) reasons.push(`separators:${seps}`);
  const authors = knownAuthorsInText(s);
  if (authors.length >= 2) reasons.push(`known-authors:${authors.join(",")}`);
  const headers = countMarkdownHeaders(s);
  if (headers >= 3) reasons.push(`md-headers:${headers}`);
  if (s.length > 4000 && section.count >= 2) reasons.push(`long:${s.length}`);
  return { mixed: reasons.length > 0, reasons, section, seps, headers, authors };
}

const AUTHOR_TITLE_RE =
  /(Hexaemeron|Commentary|Narrative|Homil|Catena Aurea|Chapter \d+|Book [IVX]+|Section \d+)/i;

export function isAuthorTitle(author) {
  return AUTHOR_TITLE_RE.test(String(author ?? ""));
}

function primaryText(entry) {
  return entry.text_es ?? entry.text_en ?? "";
}

function entryTexts(entry) {
  return [entry.text_es, entry.text_en].filter((t) => typeof t === "string" && t.length > 0);
}

export function listCommentaryFiles(root = DEFAULT_ROOT) {
  const base = path.join(root, COMMENTARIES_DIR);
  const files = [];
  (function walk(dir) {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".json")) files.push(p);
    }
  })(base);
  return files.sort();
}

export function loadCommentaries(root = DEFAULT_ROOT) {
  const files = listCommentaryFiles(root);
  const entries = [];
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      entries.push({ file: path.relative(root, file), parseError: String(err), entry: null });
      continue;
    }
    const list = Array.isArray(data) ? data : Array.isArray(data?.entries) ? data.entries : [];
    for (let i = 0; i < list.length; i++) {
      entries.push({
        file: path.relative(root, file),
        index: i,
        entry: list[i],
        meta: Array.isArray(data) ? {} : { book: data.book, chapter: data.chapter, era: data.era },
      });
    }
  }
  return { files, entries };
}

function snippet(s, n = 100) {
  const s2 = String(s ?? "").replace(/\s+/g, " ").trim();
  return s2.length > n ? s2.slice(0, n) + "…" : s2;
}

export function auditCommentaries({ root = DEFAULT_ROOT, maxExamples = 5, quiet = false } = {}) {
  const { files, entries } = loadCommentaries(root);
  const cats = {
    DUP_EXACT: [],
    DUP_SAMETEXT_DIFF_AUTHOR: [],
    MIXED_AUTHORS: [],
    AUTHOR_IS_TITLE: [],
    EMPTY_OR_TINY: [],
    SCHEMA_MISSING: [],
  };
  const counts = {
    files: files.length,
    entries: entries.length,
    DUP_EXACT: 0,
    DUP_SAMETEXT_DIFF_AUTHOR: 0,
    MIXED_AUTHORS: 0,
    AUTHOR_IS_TITLE: 0,
    EMPTY_OR_TINY: 0,
    SCHEMA_MISSING: 0,
  };
  const dupGroups = new Map(); // key -> first occurrence info
  const hashGroups = new Map(); // hash -> Set(author|work), first occurrence info
  const dupGroupCounts = new Map();

  const addExample = (cat, ex) => {
    if (cats[cat].length < maxExamples) cats[cat].push(ex);
  };

  for (const item of entries) {
    if (item.parseError) {
      counts.SCHEMA_MISSING++;
      addExample("SCHEMA_MISSING", {
        file: item.file,
        reason: "parse-error",
        error: item.parseError,
      });
      continue;
    }
    const e = item.entry || {};
    const text = primaryText(e);
    const norm = normalizeText(text);
    const hash = hashText(norm);
    const shortHash = hash.slice(0, 8);
    const base = {
      file: item.file,
      ref: e.ref,
      author: e.author,
      work: e.work,
      era: e.era,
      hash: shortHash,
      snippet: snippet(text),
    };

    // DUP_EXACT
    const dupKey = [e.era, e.author, e.work, e.ref, hash].join("\u0001");
    if (dupGroups.has(dupKey)) {
      counts.DUP_EXACT++;
      dupGroupCounts.set(dupKey, (dupGroupCounts.get(dupKey) || 1) + 1);
      const first = dupGroups.get(dupKey);
      addExample("DUP_EXACT", {
        ...base,
        firstFile: first.file,
        duplicateOf: first,
      });
    } else {
      dupGroups.set(dupKey, { file: item.file, ref: e.ref, author: e.author, work: e.work });
    }

    // DUP_SAMETEXT_DIFF_AUTHOR
    const aHashKey = `${e.author}\u0001${e.work}`;
    if (norm.length > 0) {
      let g = hashGroups.get(hash);
      if (!g) {
        g = { attributions: new Set(), entries: [] };
        hashGroups.set(hash, g);
      }
      g.attributions.add(aHashKey);
      if (g.entries.length < 2) g.entries.push({ file: item.file, ref: e.ref, author: e.author, work: e.work });
    }

    // MIXED_AUTHORS: revisar text_es y text_en de la entrada
    const texts = entryTexts(e);
    for (const t of texts) {
      const mixed = detectMixedText(t);
      if (mixed.mixed) {
        counts.MIXED_AUTHORS++;
        addExample("MIXED_AUTHORS", { ...base, reasons: mixed.reasons, snippet: snippet(t) });
        break;
      }
    }

    // AUTHOR_IS_TITLE
    if (isAuthorTitle(e.author)) {
      counts.AUTHOR_IS_TITLE++;
      addExample("AUTHOR_IS_TITLE", base);
    }

    // EMPTY_OR_TINY
    const esNorm = normalizeText(e.text_es);
    const enNorm = normalizeText(e.text_en);
    if (esNorm.length < 40 && enNorm.length < 40) {
      counts.EMPTY_OR_TINY++;
      addExample("EMPTY_OR_TINY", { ...base, lenEs: esNorm.length, lenEn: enNorm.length });
    }

    // SCHEMA_MISSING
    const missing = [];
    if (!e.era) missing.push("era");
    if (!e.author) missing.push("author");
    if (!e.ref) missing.push("ref");
    const hasText = typeof e.text_es === "string" && e.text_es.length > 0;
    const hasTextEn = typeof e.text_en === "string" && e.text_en.length > 0;
    if (!hasText && !hasTextEn) missing.push("text_es|text_en");
    if (e.era && !VALID_ERAS.has(e.era)) missing.push(`era-invalid:${e.era}`);
    if (missing.length) {
      counts.SCHEMA_MISSING++;
      addExample("SCHEMA_MISSING", { ...base, missing });
    }
  }

  // DUP_SAMETEXT_DIFF_AUTHOR: contar grupos de hash con >1 autor/obra distinto
  for (const [hash, g] of hashGroups) {
    if (g.attributions.size > 1) {
      counts.DUP_SAMETEXT_DIFF_AUTHOR++;
      addExample("DUP_SAMETEXT_DIFF_AUTHOR", {
        hash: hash.slice(0, 8),
        attributions: [...g.attributions].map((a) => a.replace("\u0001", " | ")),
        entries: g.entries,
      });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    commentariesDir: COMMENTARIES_DIR,
    counts,
    duplicateExactGroups: dupGroupCounts.size,
    examples: cats,
  };

  const reportAbs = path.join(root, REPORT_PATH);
  mkdirSync(path.dirname(reportAbs), { recursive: true });
  writeFileSync(reportAbs, JSON.stringify(report, null, 2));

  if (!quiet) {
    console.log("=== Auditoría de comentarios ===");
    console.log(`Directorio: ${COMMENTARIES_DIR} (${files.length} archivos, ${entries.length} entradas)`);
    console.log(`Reporte: ${REPORT_PATH}`);
    console.log("");
    for (const k of Object.keys(cats)) {
      console.log(`${k.padEnd(26)} ${counts[k]}`);
    }
    console.log("");
    for (const k of Object.keys(cats)) {
      if (!counts[k]) continue;
      console.log(`-- ${k} (mostrando ${cats[k].length} ejemplo(s)) --`);
      for (const ex of cats[k]) {
        console.log(JSON.stringify(ex));
      }
      console.log("");
    }
    console.log(
      `Exit: ${counts.DUP_EXACT > 0 || counts.MIXED_AUTHORS > 0 ? 1 : 0} (1 si hay DUP_EXACT o MIXED_AUTHORS)`
    );
  }

  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = auditCommentaries();
  const code = report.counts.DUP_EXACT > 0 || report.counts.MIXED_AUTHORS > 0 ? 1 : 0;
  process.exit(code);
}
