#!/usr/bin/env node
/**
 * Importador reproducible de Aquifer Open Bible Dictionary (edición española).
 *
 * Uso:
 *   node utils/build-aquifer-dictionary.mjs [ruta-al-repo-Aquifer]
 *
 * Si no se pasa ruta, usa AQUIFER_SOURCE o utils/src/AquiferOpenBibleDictionary.
 * No modifica el repositorio de origen. Solo lee spa/json/*.json y spa/metadata.json.
 * Salida: public/data/dictionary-aquifer/
 *   manifest.json, search-index.json, attribution.json, articles/XX.json
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const sourceArg = process.argv[2] || process.env.AQUIFER_SOURCE || path.join(root, "utils/src/AquiferOpenBibleDictionary");
const sourceDir = path.resolve(sourceArg);
const spaDir = path.join(sourceDir, "spa");
const jsonDir = path.join(spaDir, "json");
const outDir = path.join(root, "public/data/dictionary-aquifer");
const correctionsFile = path.join(__dirname, "aquifer-title-corrections.json");
const bssMetaFile = path.join(root, "public/data/rv1909/spa/metadata.json");

const SHORT_THRESHOLD = 260;
const SORT_LOCALE = "es";

function fail(msg) {
  console.error("ERROR:", msg);
  process.exit(1);
}

if (!existsSync(jsonDir)) fail(`No se encontró el corpus español en ${jsonDir}`);
if (!existsSync(path.join(spaDir, "metadata.json"))) fail("Falta spa/metadata.json");
if (!existsSync(bssMetaFile)) fail("Falta public/data/rv1909/spa/metadata.json (índice de la RV1909)");

const escapeHtml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function decodeEntities(s) {
  return String(s ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function stripTags(html) {
  return decodeEntities(String(html ?? "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function plainBody(content) {
  const m = String(content ?? "").match(/<h1[^>]*>[\s\S]*?<\/h1>/i);
  const rest = m ? String(content).replace(m[0], " ") : String(content ?? "");
  return stripTags(rest);
}

function normalizeSearchText(s) {
  return String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractH1(content) {
  const m = String(content ?? "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return null;
  const text = decodeEntities(m[1].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return text || null;
}

function cleanH1Title(h1) {
  return String(h1 ?? "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function titleCaseSpanish(text) {
  const minor = new Set(["de", "del", "la", "las", "el", "los", "y", "e", "o", "u", "en", "al", "a", "con", "por", "para", "sin", "un", "una", "su", "sus", "lo"]);
  const words = cleanH1Title(text).split(" ");
  return words
    .map((w, i) => {
      const low = w.toLocaleLowerCase("es");
      if (i > 0 && minor.has(low.replace(/[^a-záéíóúüñ]/g, ""))) return low;
      // Conserva mayúsculas internas si la palabra no está toda en mayúsculas.
      if (w !== w.toUpperCase()) return w;
      return low.charAt(0).toLocaleUpperCase("es") + low.slice(1);
    })
    .join(" ");
}

/* ---------- Índice bíblico de BSS (RV1909, 66 libros) ---------- */

const bssMeta = JSON.parse(readFileSync(bssMetaFile, "utf8"));
const bssBooks = new Map(); // file ("01") -> { name, usfm, chapters: Map(ch -> maxVerse) }
for (const [ingredient, info] of Object.entries(bssMeta.scripture_burrito?.ingredients || {})) {
  const m = String(ingredient).match(/^json\/(\d+)\.content\.json$/);
  if (!m) continue;
  const file = m[1];
  let bookName = "";
  let usfm = "";
  const chapters = new Map();
  for (const [code, refs] of Object.entries(info?.scope || {})) {
    if (!usfm) usfm = code;
    for (const ref of refs || []) {
      const mm = String(ref).match(/^(.+?)\s+(\d+):(\d+)$/);
      if (!mm) continue;
      if (!bookName) bookName = mm[1];
      const ch = Number(mm[2]);
      const v = Number(mm[3]);
      chapters.set(ch, Math.max(chapters.get(ch) || 0, v));
    }
  }
  bssBooks.set(file, { name: bookName || `Libro ${file}`, usfm, chapters });
}

function parseBagRef(raw) {
  const s = String(raw ?? "").trim();
  if (!/^\d{8}$/.test(s)) return null;
  const book = Number(s.slice(0, 2));
  const chapter = Number(s.slice(2, 5));
  const verse = Number(s.slice(5, 8));
  if (!book || !chapter || !verse) return null;
  return { book, chapter, verse, raw: s };
}

function validateBssRef(ref) {
  if (!ref) return { valid: false, reason: "invalid-format" };
  if (ref.book < 1 || ref.book > 66) return { valid: false, reason: "outside-66-books" };
  const file = String(ref.book).padStart(2, "0");
  const book = bssBooks.get(file);
  if (!book) return { valid: false, reason: "unknown-book" };
  const maxVerse = book.chapters.get(ref.chapter);
  if (!maxVerse) return { valid: false, reason: "unknown-chapter" };
  if (ref.verse > maxVerse) return { valid: false, reason: "unknown-verse" };
  return { valid: true, file, bookName: book.name };
}

function refLabel(start, end) {
  const a = validateBssRef(start);
  const name = a.valid ? a.bookName : `Libro ${start.book}`;
  let label = `${name} ${start.chapter}:${start.verse}`;
  if (end && end.raw !== start.raw) {
    const b = validateBssRef(end);
    if (end.book === start.book && end.chapter === start.chapter) {
      label += `–${end.verse}`;
    } else if (b.valid) {
      label += `–${b.bookName} ${end.chapter}:${end.verse}`;
    } else {
      label += `–${end.chapter}:${end.verse}`;
    }
  }
  return label;
}

/* ---------- Fuente Aquifer ---------- */

const meta = JSON.parse(readFileSync(path.join(spaDir, "metadata.json"), "utf8"));
const resourceMeta = meta.resource_metadata || {};
const articleMeta = meta.article_metadata || {};
const rawEntries = [];
for (const file of readdirSync(jsonDir).filter((f) => f.endsWith(".json")).sort()) {
  const list = JSON.parse(readFileSync(path.join(jsonDir, file), "utf8"));
  if (!Array.isArray(list)) continue;
  for (const item of list) rawEntries.push({ ...item, _sourceFile: file });
}

const correctionsData = JSON.parse(readFileSync(correctionsFile, "utf8"));
const corrections = new Map((correctionsData.corrections || []).map((c) => [String(c.id), c]));

const byId = new Map(rawEntries.map((e) => [String(e.content_id), e]));
const allIds = new Set(byId.keys());

/* ---------- Duplicados exactos ---------- */
const contentGroups = new Map();
for (const e of rawEntries) {
  const key = String(e.content || "").trim();
  if (!key) continue;
  if (!contentGroups.has(key)) contentGroups.set(key, []);
  contentGroups.get(key).push(e);
}
const duplicateGroups = [];
const duplicateMap = new Map(); // id duplicado -> id principal
for (const group of contentGroups.values()) {
  if (group.length < 2) continue;
  const sorted = group.slice().sort((a, b) => String(a.content_id).localeCompare(String(b.content_id)));
  const primary = String(sorted[0].content_id);
  duplicateGroups.push({
    primary,
    title: sorted[0].title,
    duplicates: sorted.slice(1).map((e) => String(e.content_id)),
  });
  for (const e of sorted.slice(1)) duplicateMap.set(String(e.content_id), primary);
}

/* ---------- Enlaces internos y remisiones ---------- */

function resourceLinks(content) {
  const out = [];
  const re = /<data\b[^>]*class="resource-ref"[^>]*>[\s\S]*?<\/data>/gi;
  let m;
  while ((m = re.exec(String(content ?? "")))) {
    const tag = m[0];
    const id = (tag.match(/data-content-id="([^"]+)"/) || [])[1];
    if (id) out.push(String(id));
  }
  return out;
}

function resolveTargetId(id) {
  let current = String(id);
  const seen = new Set();
  while (duplicateMap.has(current) && !seen.has(current)) {
    seen.add(current);
    current = duplicateMap.get(current);
  }
  return current;
}

// Grafo de referencias internas por content_id.
const graph = new Map();
for (const e of rawEntries) {
  const id = String(e.content_id);
  const targets = [...new Set(resourceLinks(e.content).map(resolveTargetId))];
  graph.set(id, targets);
}

// Tarjan SCC sobre el grafo completo (detecta ciclos de cualquier longitud).
function findSccs(nodes, edges) {
  let index = 0;
  const indices = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const sccs = [];
  function strong(v) {
    indices.set(v, index);
    low.set(v, index);
    index += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of edges(v)) {
      if (!indices.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), indices.get(w)));
      }
    }
    if (low.get(v) === indices.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || edges(v).includes(v)) sccs.push(comp);
    }
  }
  for (const n of nodes) if (!indices.has(n)) strong(n);
  return sccs;
}

const allCycleSccs = findSccs(allIds, (id) => (graph.get(id) || []).filter((t) => allIds.has(t)));
const cycleGroupById = new Map();
for (let i = 0; i < allCycleSccs.length; i += 1) {
  for (const id of allCycleSccs[i]) cycleGroupById.set(id, i);
}

// Clasificación funcional: remisión pura, puente, artículo completo o entrada breve.
function classify(entry, plain) {
  const hasResource = resourceLinks(entry.content).length > 0;
  const startsWithSee = /^(Ver|Véase|Vease)\b/i.test(plain);
  if (hasResource && startsWithSee) {
    return plain.length > SHORT_THRESHOLD ? "bridge" : "pure-remission";
  }
  if (hasResource && plain.length <= SHORT_THRESHOLD) {
    return "bridge";
  }
  return plain.length <= SHORT_THRESHOLD ? "brief" : "complete";
}

/* ---------- Correcciones de título ---------- */

function englishTitleFor(entry) {
  const am = articleMeta[String(entry.content_id)];
  if (!am || !am.localizations) return null;
  const eng = am.localizations.eng;
  if (!eng || !eng.title) return null;
  // Solo si el título del registro español coincide con el título inglés localizado:
  // es un título sin traducir en el corpus español.
  if (normalizeSearchText(eng.title) === normalizeSearchText(entry.title)) {
    return eng.title;
  }
  return null;
}

const titleCorrectionsLog = [];
function computeTitle(entry) {
  const id = String(entry.content_id);
  const original = String(entry.title ?? "").trim();
  const h1 = extractH1(entry.content);
  const h1Clean = h1 ? cleanH1Title(h1) : null;
  const explicit = corrections.get(id);
  const aliases = new Set();

  let canonical = original;
  let reason = "";
  let source = "provider-title";

  if (explicit?.canonical) {
    canonical = explicit.canonical;
    reason = explicit.reason || "Corrección explícita verificada.";
    source = "manual-correction";
    if (original && original !== canonical) aliases.add(original);
    for (const a of explicit.aliases || []) if (a && a !== canonical) aliases.add(a);
  } else if (h1 && englishTitleFor(entry) && normalizeSearchText(h1Clean) !== normalizeSearchText(original)) {
    // Título inglés sin traducir y H1 en español distinto: usar H1 español como canónico.
    const tc = titleCaseSpanish(h1Clean);
    if (tc && tc.toLowerCase() !== original.toLowerCase()) {
      canonical = tc;
      reason = "El campo title coincide con el título inglés localizado; se usa el H1 español como título canónico.";
      source = "h1-spanish";
      if (original && original !== canonical) aliases.add(original);
    }
  } else if (!original) {
    canonical = h1Clean ? titleCaseSpanish(h1Clean) : `Entrada ${id}`;
    reason = "Sin título del proveedor; se deriva del H1 o del identificador.";
    source = "fallback-id";
  }

  if (h1Clean && h1Clean.toLowerCase() !== canonical.toLowerCase()) {
    // Alias útil sin asterisco y con capitalización legible; se conserva también la forma original.
    const h1Alias = h1Clean === h1Clean.toUpperCase() ? titleCaseSpanish(h1Clean) : h1Clean;
    if (h1Alias && h1Alias.toLowerCase() !== canonical.toLowerCase()) aliases.add(h1Alias);
    if (h1Clean && h1Clean.toLowerCase() !== canonical.toLowerCase()) aliases.add(h1Clean);
  }
  if (entry.index_reference) {
    const idx = decodeEntities(String(entry.index_reference)).replace(/\s+/g, " ").trim();
    if (idx && normalizeSearchText(idx) !== normalizeSearchText(canonical) && idx.length > 1) {
      // index_reference suele ser el título en minúsculas; solo como alias de búsqueda.
      aliases.add(idx);
    }
  }
  // Alias por partes de títulos compuestos ("Abdías, Libro de" -> "Abdías" no; evitamos ruido).
  const cleanAliases = [...aliases].map((a) => String(a).trim()).filter((a) => a && a.toLowerCase() !== canonical.toLowerCase());

  if (source !== "provider-title" || canonical.toLowerCase() !== original.toLowerCase()) {
    titleCorrectionsLog.push({
      id,
      original,
      canonical,
      h1: h1Clean,
      source,
      reason,
      aliases: cleanAliases,
    });
  }
  return { canonical, original, aliases: cleanAliases, h1: h1Clean, source, reason };
}

/* ---------- Saneador HTML ---------- */

const ALLOWED_TAGS = new Set([
  "p", "br", "hr", "em", "strong", "b", "i", "u", "s", "span", "div",
  "ol", "ul", "li", "blockquote", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "colgroup", "col", "a", "sup", "sub", "code", "pre", "dl", "dt", "dd",
  "h2", "h3", "h4", "h5", "h6",
]);
const VOID_TAGS = new Set(["br", "hr", "col", "img"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "noscript", "template", "form", "input", "button", "textarea", "select"]);

function safeHref(raw) {
  const url = decodeEntities(String(raw || "").trim());
  if (!url) return "";
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return url;
  return "";
}

function sanitizeHtmlBasic(html) {
  const input = String(html ?? "");
  let out = "";
  let i = 0;
  let openAnchors = 0;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt < 0) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, lt);
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      i = end < 0 ? input.length : end + 3;
      continue;
    }
    const gt = input.indexOf(">", lt + 1);
    if (gt < 0) {
      out += "&lt;" + input.slice(lt + 1);
      break;
    }
    const rawTag = input.slice(lt + 1, gt);
    const closing = rawTag.startsWith("/");
    const nameMatch = rawTag.match(/^\/?\s*([a-zA-Z0-9]+)/);
    const name = (nameMatch?.[1] || "").toLowerCase();
    if (!name) {
      out += "&lt;" + escapeHtml(rawTag) + "&gt;";
      i = gt + 1;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      // Salta hasta el cierre correspondiente (o hasta el final si no aparece).
      if (!closing) {
        const re = new RegExp(`</\\s*${name}\\s*>`, "i");
        const rest = input.slice(gt + 1);
        const m = rest.match(re);
        i = m ? gt + 1 + m.index + m[0].length : input.length;
      } else {
        i = gt + 1;
      }
      continue;
    }
    if (!ALLOWED_TAGS.has(name)) {
      i = gt + 1;
      continue;
    }
    if (closing) {
      if (VOID_TAGS.has(name)) {
        i = gt + 1;
        continue;
      }
      if (name === "a") {
        if (openAnchors > 0) {
          out += "</a>";
          openAnchors -= 1;
        }
        i = gt + 1;
        continue;
      }
      out += `</${name}>`;
      i = gt + 1;
      continue;
    }
    let attrs = "";
    if (name === "a") {
      const hrefMatch = rawTag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const href = safeHref(hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "");
      if (!href) {
        // Enlaces sin destino (anclas vacías de Aquifer): conservar solo el texto.
        i = gt + 1;
        continue;
      }
      attrs = ` href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"`;
      openAnchors += 1;
    }
    out += `<${name}${attrs}>`;
    i = gt + 1;
  }
  return out;
}

/* ---------- Procesamiento de cada entrada ---------- */

const entriesOut = [];
const articleShards = new Map(); // "00".."99" -> object id -> article
const searchEntries = [];
const brokenLinks = [];
const cyclesOut = new Map(); // key -> { ids: [] }
const refStats = { total: 0, valid: 0, invalid: 0, invalidReasons: {}, apocrypha: 0, associationRefs: 0, associationRefsOutside66: 0 };
const linkStats = { total: 0, broken: 0, resolved: 0 };
let totalChars = 0;
let totalWords = 0;

const processed = [];
for (const entry of rawEntries) {
  const id = String(entry.content_id);
  const titleInfo = computeTitle(entry);
  const plain = plainBody(entry.content);
  const wordCount = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  totalChars += plain.length;
  totalWords += wordCount;
  const type = classify(entry, plain);
  processed.push({ entry, id, titleInfo, plain, type, wordCount });
}

for (const item of processed) {
  const { entry, id, titleInfo, plain, type, wordCount } = item;
  let content = String(entry.content ?? "");
  const replacements = [];

  // Extrae y elimina el H1 (se muestra aparte como título canónico).
  content = content.replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, "");

  // Referencias bíblicas inline.
  content = content.replace(/<data\b[^>]*class="bible-ref"[^>]*>[\s\S]*?<\/data>/gi, (tag) => {
    const startRaw = (tag.match(/data-start-ref="([^"]+)"/) || [])[1] || "";
    const endRaw = (tag.match(/data-end-ref="([^"]+)"/) || [])[1] || startRaw;
    const inner = tag.replace(/^<data\b[^>]*>/i, "").replace(/<\/data>\s*$/i, "");
    const label = stripTags(inner) || refLabel(parseBagRef(startRaw) || { book: 0, chapter: 0, verse: 0 }, parseBagRef(endRaw));
    const start = parseBagRef(startRaw);
    const end = parseBagRef(endRaw) || start;
    const v = validateBssRef(start);
    refStats.total += 1;
    if (v.valid) {
      refStats.valid += 1;
      const endFile = end?.book ? String(end.book).padStart(2, "0") : v.file;
      const endOk = end ? validateBssRef(end).valid : true;
      const labelFull = refLabel(start, end);
      const token = `@@REP${replacements.length}@@`;
      replacements.push(
        `<button type="button" class="dict-bref" data-file="${v.file}" data-chapter="${start.chapter}" data-verse="${start.verse}" data-end-file="${endFile}" data-end-chapter="${end?.chapter || start.chapter}" data-end-verse="${end?.verse || start.verse}" data-ref="${escapeHtml(labelFull)}" title="${escapeHtml(labelFull)}">${escapeHtml(label)}</button>` +
          (endOk ? "" : "")
      );
      return token;
    }
    refStats.invalid += 1;
    refStats.invalidReasons[v.reason] = (refStats.invalidReasons[v.reason] || 0) + 1;
    if (v.reason === "outside-66-books") refStats.apocrypha += 1;
    const token = `@@REP${replacements.length}@@`;
    replacements.push(
      `<span class="dict-ref-unavailable" data-ref-unavailable="${escapeHtml(v.reason)}" title="Referencia no disponible en las versiones de 66 libros">${escapeHtml(label)}</span>`
    );
    return token;
  });

  // Referencias internas.
  const brokenForEntry = new Set();
  const entryLinks = [];
  content = content.replace(/<data\b[^>]*class="resource-ref"[^>]*>[\s\S]*?<\/data>/gi, (tag) => {
    const targetRaw = (tag.match(/data-content-id="([^"]+)"/) || [])[1] || "";
    const inner = tag.replace(/^<data\b[^>]*>/i, "").replace(/<\/data>\s*$/i, "");
    const label = stripTags(inner) || targetRaw;
    const target = resolveTargetId(targetRaw);
    linkStats.total += 1;
    if (targetRaw && allIds.has(target)) {
      linkStats.resolved += 1;
      entryLinks.push(target);
      return `\u0000REP${replacements.length}\u0000` + (() => {
        replacements.push(
          `<button type="button" class="dict-xref" data-dict-id="${escapeHtml(target)}">${escapeHtml(label)}</button>`
        );
        return "";
      })();
    }
    linkStats.broken += 1;
    if (targetRaw) {
      brokenForEntry.add(targetRaw);
      brokenLinks.push({ sourceId: id, sourceTitle: titleInfo.canonical, targetId: targetRaw, label });
    }
    return `\u0000REP${replacements.length}\u0000` + (() => {
      replacements.push(
        `<span class="dict-missing-link" title="Contenido no disponible en español">${escapeHtml(label)}</span>`
      );
      return "";
    })();
  });

  // Sanea el HTML original preservando los placeholders (aún no son etiquetas).
  content = sanitizeHtmlBasic(content);
  content = content.replace(/@@REP(\d+)@@/g, (_, n) => replacements[Number(n)] ?? "");
  content = content.replace(/\u0000REP(\d+)\u0000/g, (_, n) => replacements[Number(n)] ?? "");

  // Referencias estructuradas (associations.passage), en formato compacto "start[–end]".
  // El runtime reconstruye etiquetas y validez con manifest.bibleBooks.
  const refs = [];
  const seenRefs = new Set();
  for (const p of entry.associations?.passage || []) {
    const start = parseBagRef(p.start_ref);
    const end = parseBagRef(p.end_ref) || start;
    if (!start) continue;
    refStats.associationRefs += 1;
    if (start.book > 66) refStats.associationRefsOutside66 += 1;
    const compact = end.raw !== start.raw ? `${start.raw}-${end.raw}` : start.raw;
    if (seenRefs.has(compact)) continue;
    seenRefs.add(compact);
    refs.push(compact);
  }

  // Remisión: destino primario y resolución segura de cadenas.
  const allOutgoing = [...new Set(entryLinks)];
  let remissionTarget = null;
  let resolvedTarget = null;
  let remissionBroken = false;
  if ((type === "pure-remission" || type === "bridge") && allOutgoing.length > 0) {
    remissionTarget = allOutgoing[0];
    remissionBroken = brokenForEntry.size > 0 && !allIds.has(remissionTarget);
    // Sigue la cadena de remisiones con detección de ciclos y destinos rotos.
    const visited = new Set([id]);
    let current = remissionTarget;
    while (current && allIds.has(current) && !visited.has(current)) {
      visited.add(current);
      const nextEntry = byId.get(current);
      if (!nextEntry) break;
      const nextType = processed.find((p) => p.id === current)?.type;
      const nextTargets = graph.get(current) || [];
      if ((nextType === "pure-remission" || nextType === "bridge") && nextTargets.length > 0) {
        current = nextTargets[0];
      } else {
        resolvedTarget = current;
        break;
      }
    }
    if (!resolvedTarget && current && !allIds.has(current)) {
      remissionBroken = true;
      resolvedTarget = null;
    }
    if (!resolvedTarget && allIds.has(current)) resolvedTarget = current; // ciclo: se queda en el último nodo
  }

  const cycleIds = cycleGroupById.has(id)
    ? allCycleSccs[cycleGroupById.get(id)].map(String)
    : [];
  if (cycleIds.length) {
    const key = `${cycleGroupById.get(id)}`;
    if (!cyclesOut.has(key)) cyclesOut.set(key, { ids: cycleIds, titles: [] });
  }

  const category = entry.associations?.acai?.[0]?.type || null;
  const dupTarget = duplicateMap.get(id) || null;

  const article = {
    id,
    title: titleInfo.canonical,
    originalTitle: titleInfo.original,
    h1: titleInfo.h1,
    aliases: titleInfo.aliases,
    titleSource: titleInfo.source,
    titleReason: titleInfo.reason || undefined,
    category,
    type,
    content,
    refs,
    links: allOutgoing,
    remissionTarget: remissionTarget || undefined,
    resolvedTarget: resolvedTarget || undefined,
    brokenTargets: [...brokenForEntry],
    duplicateOf: dupTarget || undefined,
    cycle: cycleIds.length ? cycleIds : undefined,
    wordCount,
    charCount: plain.length,
    source: {
      resourceCode: resourceMeta.resource_code || "AquiferOpenBibleDictionary",
      contentId: id,
      referenceId: entry.reference_id ?? null,
      version: entry.version || null,
      language: entry.language || "spa",
      sourceFile: entry._sourceFile || null,
    },
  };

  const shard = id.slice(-2).padStart(2, "0");
  if (!articleShards.has(shard)) articleShards.set(shard, {});
  articleShards.get(shard)[id] = article;

  // Índice de búsqueda: excluye duplicados exactos y remisiones puras con destino resuelto no se excluyen,
  // pero se penalizan en el motor de búsqueda.
  entriesOut.push(article);
  if (!dupTarget) {
    searchEntries.push({
      id,
      title: titleInfo.canonical,
      normTitle: normalizeSearchText(titleInfo.canonical),
      aliases: titleInfo.aliases.filter((a) => normalizeSearchText(a) !== normalizeSearchText(titleInfo.canonical)),
      normAliases: [...new Set(titleInfo.aliases.map(normalizeSearchText).filter((a) => a && a !== normalizeSearchText(titleInfo.canonical)))],
      type,
      target: resolvedTarget || remissionTarget || undefined,
    });
  }
}

// Títulos de los ciclos.
for (const cyc of cyclesOut.values()) {
  cyc.titles = cyc.ids.map((id) => byId.get(id)?.title || id);
}

/* ---------- Orden alfabético y salida ---------- */

entriesOut.sort((a, b) => a.title.localeCompare(b.title, SORT_LOCALE, { sensitivity: "base" }));
searchEntries.sort((a, b) => a.title.localeCompare(b.title, SORT_LOCALE, { sensitivity: "base" }));

const countsByType = { complete: 0, brief: 0, "pure-remission": 0, bridge: 0 };
for (const e of entriesOut) countsByType[e.type] = (countsByType[e.type] || 0) + 1;

const pureRemissionIds = new Set(entriesOut.filter((e) => e.type === "pure-remission").map((e) => e.id));
const pureRemissionCycles = allCycleSccs.filter((c) => c.every((id) => pureRemissionIds.has(id)));
const brokenInPureRemissions = brokenLinks.filter((b) => pureRemissionIds.has(b.sourceId));
const aliasCount = entriesOut.reduce((n, e) => n + e.aliases.length, 0);
const titleCorrections = titleCorrectionsLog;
const stats = {
  entries: entriesOut.length,
  uniqueIds: new Set(entriesOut.map((e) => e.id)).size,
  uniqueCanonicalTitles: new Set(entriesOut.map((e) => normalizeSearchText(e.title))).size,
  duplicateGroups: duplicateGroups.length,
  duplicateEntries: duplicateMap.size,
  entriesWithAliases: entriesOut.filter((e) => e.aliases.length > 0).length,
  totalAliases: aliasCount,
  titleMismatches: entriesOut.filter((e) => e.h1 && normalizeSearchText(e.h1) !== normalizeSearchText(e.originalTitle)).length,
  titlesWithoutH1: entriesOut.filter((e) => !e.h1).length,
  explicitCorrections: corrections.size,
  englishTitleCorrections: titleCorrectionsLog.filter((c) => c.source === "h1-spanish").length,
  h1NoChange: 0,
  types: countsByType,
  words: totalWords,
  chars: totalChars,
  references: refStats,
  links: linkStats,
  brokenLinkTargets: brokenLinks.length,
  brokenLinkEntries: new Set(brokenLinks.map((b) => b.sourceId)).size,
  brokenLinkUniqueTargets: new Set(brokenLinks.map((b) => b.targetId)).size,
  brokenLinksInPureRemissions: brokenInPureRemissions.length,
  cycleSccsAll: allCycleSccs.length,
  cycleSccsPureRemissions: pureRemissionCycles.length,
  entriesInAnyCycle: [...new Set(allCycleSccs.flat())].length,
};

if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
mkdirSync(path.join(outDir, "articles"), { recursive: true });

const sourceCommitFile = path.join(sourceDir, ".git/HEAD");
let sourceCommit = null;
try {
  const head = readFileSync(sourceCommitFile, "utf8").trim();
  if (head.startsWith("ref:")) {
    const refFile = path.join(sourceDir, ".git", head.slice(5).trim());
    if (existsSync(refFile)) sourceCommit = readFileSync(refFile, "utf8").trim();
  } else sourceCommit = head;
} catch {
  /* sin git */
}

const attribution = {
  title: "Aquifer Open Bible Dictionary",
  resourceCode: resourceMeta.resource_code || "AquiferOpenBibleDictionary",
  version: resourceMeta.version || null,
  resourceType: resourceMeta.resource_type || "Bible Dictionary",
  copyright: "© 2026 Mission Mutual",
  adaptation: "Adaptación de Tyndale Open Bible Dictionary © 2023 Tyndale House Publishers.",
  adaptationNotice: decodeEntities(String(resourceMeta.adaptation_notice || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(),
  license: {
    name: "Creative Commons Atribución-CompartirIgual 4.0 Internacional (CC BY-SA 4.0)",
    shortName: "CC BY-SA 4.0",
    url: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
  sourceRepository: "https://github.com/BibleAquifer/AquiferOpenBibleDictionary",
  language: "spa",
  sourceCommit,
  sourceDate: resourceMeta.date_created || null,
  modifications: [
    "Importación únicamente de la edición española (spa/json y spa/metadata.json); se descartan PDF, DOCX, Markdown y los idiomas distintos del español.",
    "Conversión de etiquetas <data class=\"bible-ref\"> y <data class=\"resource-ref\"> a controles navegables de BSS; las referencias fuera del canon de 66 libros se marcan como no disponibles.",
    "Saneamiento del HTML: se permiten solo etiquetas de contenido seguras, sin scripts, estilos, eventos ni atributos no permitidos.",
    "Eliminación del <h1> repetido en el cuerpo (el título se muestra desde el índice) y normalización de títulos con correcciones explícitas y alias.",
    "Deduplicación de artículos con contenido exactamente duplicado, conservando identificadores y relaciones originales.",
    "Resolución de remisiones con detección de ciclos y destinos inexistentes; se conserva el texto original de cada remisión.",
    "Generación de índices de búsqueda normalizados y fragmentos de artículo bajo demanda para uso offline.",
  ],
};

const manifest = {
  generated: new Date().toISOString().slice(0, 10),
  schemaVersion: 1,
  source: {
    repository: attribution.sourceRepository,
    language: "spa",
    version: attribution.version,
    commit: sourceCommit,
    files: readdirSync(jsonDir).filter((f) => f.endsWith(".json")).sort(),
  },
  attribution,
  bibleBooks: {
    ...Object.fromEntries(
      [...bssBooks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([file, b]) => [
        file,
        { name: b.name, usfm: b.usfm, canonical: true, chapters: Object.fromEntries([...b.chapters.entries()].sort((a, b) => a[0] - b[0])) },
      ])
    ),
    // Libros deuterocanónicos de Aquifer: se etiquetan pero no navegan en BSS (canon de 66 libros).
    "68": { name: "Tobit", usfm: "TOB", canonical: false, chapters: {} },
    "69": { name: "Judit", usfm: "JDT", canonical: false, chapters: {} },
    "70": { name: "Ester griego (adiciones)", usfm: "ESG", canonical: false, chapters: {} },
    "71": { name: "Sabiduría", usfm: "WIS", canonical: false, chapters: {} },
    "72": { name: "Eclesiástico", usfm: "SIR", canonical: false, chapters: {} },
    "73": { name: "Baruc", usfm: "BAR", canonical: false, chapters: {} },
    "77": { name: "Bel y el Dragón", usfm: "BEL", canonical: false, chapters: {} },
    "78": { name: "1 Macabeos", usfm: "1MA", canonical: false, chapters: {} },
    "79": { name: "2 Macabeos", usfm: "2MA", canonical: false, chapters: {} },
    "80": { name: "3 Macabeos", usfm: "3MA", canonical: false, chapters: {} },
    "82": { name: "1 Esdras", usfm: "1ES", canonical: false, chapters: {} },
    "83": { name: "2 Esdras", usfm: "2ES", canonical: false, chapters: {} },
  },
  stats,
  duplicateGroups,
  titleCorrectionsCount: titleCorrections.length,
  titleCorrections: titleCorrections.map((c) => ({
    id: c.id,
    original: c.original,
    canonical: c.canonical,
    h1: c.h1,
    source: c.source,
    reason: c.reason,
  })),
  cycles: [...cyclesOut.values()],
  brokenLinks,
  pureRemissionCycles: pureRemissionCycles.map((ids) => ({ ids, titles: ids.map((id) => byId.get(id)?.title || id) })),
  categories: [...new Set(entriesOut.map((e) => e.category).filter(Boolean))].sort(),
  shards: [...articleShards.keys()].sort(),
};

// Índice de búsqueda compacto (sin contenido de artículos).
const searchIndex = searchEntries.map((e) => ({
  id: e.id,
  t: e.title,
  nt: e.normTitle,
  a: e.aliases.length ? e.aliases : undefined,
  na: e.normAliases.length ? e.normAliases : undefined,
  ty: e.type,
  tg: e.target || undefined,
}));

// Escritura de archivos compactos.
function writeJson(rel, value) {
  const file = path.join(outDir, rel);
  writeFileSync(file, JSON.stringify(value));
  return statSync(file).size;
}

let totalBytes = 0;
totalBytes += writeJson("manifest.json", manifest);
totalBytes += writeJson("attribution.json", attribution);
totalBytes += writeJson("search-index.json", searchIndex);
for (const [shard, map] of [...articleShards.entries()].sort(([a], [b]) => a.localeCompare(b))) {
  totalBytes += writeJson(`articles/${shard}.json`, map);
}
const manifestWithSize = { ...manifest, outputBytes: totalBytes, contentHash: createHash("sha256").update(JSON.stringify(searchIndex)).digest("hex").slice(0, 16) };
writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifestWithSize, null, 2));

console.log("Aquifer Dictionary → BSS");
console.log(`  Entradas: ${stats.entries} (ids únicos ${stats.uniqueIds}, títulos canónicos únicos ${stats.uniqueCanonicalTitles})`);
console.log(`  Tipos: ${JSON.stringify(countsByType)}`);
console.log(`  Duplicados exactos: ${stats.duplicateGroups} grupos / ${stats.duplicateEntries} entradas`);
console.log(`  Títulos: ${stats.titleMismatches} discrepancias title/H1, ${stats.titlesWithoutH1} sin H1, ${stats.explicitCorrections} correcciones manuales, ${stats.englishTitleCorrections} títulos ingleses corregidos con H1`);
console.log(`  Referencias: ${refStats.total} total, ${refStats.valid} válidas, ${refStats.invalid} no disponibles (${refStats.apocrypha} fuera de 66 libros)`);
console.log(`  Enlaces internos: ${linkStats.total} total, ${linkStats.broken} rotos en ${stats.brokenLinkEntries} entradas (${stats.brokenLinkUniqueTargets} destinos), ${stats.brokenLinksInPureRemissions} en remisiones puras`);
console.log(`  Ciclos: ${stats.cycleSccsAll} SCC en el grafo completo; ${stats.cycleSccsPureRemissions} en remisiones puras`);
console.log(`  Palabras: ${totalWords}; tamaño salida: ${(totalBytes / 1024 / 1024).toFixed(2)} MiB`);
console.log(`  Salida: ${path.relative(root, outDir)}`);

// Informe de auditoría reproducible para el reporte final.
const auditOut = path.join(__dirname, "aquifer-audit-output.json");
writeFileSync(
  auditOut,
  JSON.stringify(
    {
      stats,
      duplicateGroups,
      pureRemissionCycles: manifest.pureRemissionCycles,
      brokenLinks,
      titleCorrections,
    },
    null,
    2
  )
);
