#!/usr/bin/env node
/**
 * Genera las introducciones de los 66 libros desde la API oficial de Wikipedia en español.
 * Salida: public/data/intros/books.json
 *   { "01": { "title": "Génesis", "extract": "...", "markdown": "# Introducción al Génesis\n\n...",
 *             "url": "...", "license": "CC BY-SA 4.0", "images": [{ "src", "alt", "caption", "credit" }] }, ... }
 *
 * Usa el artículo COMPLETO (REST /api/rest_v1/page/html/{titulo}, sin exintro), lo convierte
 * a Markdown limpio (H1 "Introducción al {Libro}", secciones H2/H3, sin referencias,
 * plantillas, infoboxes ni tablas) y descarga las imágenes prioritarias a public/data/intros/images/.
 * Si un artículo no existe o falla la API, se marca como faltante y no se inventa texto.
 *
 * Uso: node utils/build-book-intros.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ROOT = process.cwd();
const INDEX = join(ROOT, "public", "data", "rv1909", "spa", "index.json");
const OUT = join(ROOT, "public", "data", "intros", "books.json");
const IMAGE_DIR = join(ROOT, "public", "data", "intros", "images");
const CREDITS = join(ROOT, "CREDITS.md");
const API = "https://es.wikipedia.org/w/api.php";
const REST_HTML = "https://es.wikipedia.org/api/rest_v1/page/html/";
const UA = "StudySuite-BBS-intros/1.0 (https://github.com/emanuelEnGithub/bss)";

/** Títulos candidatos por archivo de libro (01..66). Se prueban en orden. */
const CANDIDATES = {
  "01": ["Libro del Génesis", "Génesis"],
  "02": ["Libro del Éxodo", "Éxodo"],
  "03": ["Levítico"],
  "04": ["Números (Biblia)", "Libro de los Números"],
  "05": ["Deuteronomio"],
  "06": ["Libro de Josué"],
  "07": ["Libro de los Jueces"],
  "08": ["Libro de Rut"],
  "09": ["Primer libro de Samuel", "Libros de Samuel"],
  "10": ["Segundo libro de Samuel", "Libros de Samuel"],
  "11": ["Primer libro de los Reyes", "Libros de los Reyes"],
  "12": ["Segundo libro de los Reyes", "Libros de los Reyes"],
  "13": ["Primer libro de las Crónicas", "Libros de las Crónicas"],
  "14": ["Segundo libro de las Crónicas", "Libros de las Crónicas"],
  "15": ["Libro de Esdras"],
  "16": ["Libro de Nehemías"],
  "17": ["Libro de Ester"],
  "18": ["Libro de Job"],
  "19": ["Salmos"],
  "20": ["Libro de los Proverbios", "Proverbios"],
  "21": ["Eclesiastés"],
  "22": ["Cantar de los Cantares"],
  "23": ["Libro de Isaías"],
  "24": ["Libro de Jeremías"],
  "25": ["Lamentaciones"],
  "26": ["Libro de Ezequiel"],
  "27": ["Libro de Daniel"],
  "28": ["Libro de Oseas"],
  "29": ["Libro de Joel"],
  "30": ["Libro de Amós"],
  "31": ["Libro de Abdías"],
  "32": ["Libro de Jonás"],
  "33": ["Libro de Miqueas"],
  "34": ["Libro de Nahúm"],
  "35": ["Libro de Habacuc"],
  "36": ["Libro de Sofonías"],
  "37": ["Libro de Ageo"],
  "38": ["Libro de Zacarías"],
  "39": ["Libro de Malaquías"],
  "40": ["Evangelio de Mateo"],
  "41": ["Evangelio de Marcos"],
  "42": ["Evangelio de Lucas"],
  "43": ["Evangelio de Juan"],
  "44": ["Hechos de los Apóstoles"],
  "45": ["Epístola a los Romanos"],
  "46": ["Primera epístola a los Corintios"],
  "47": ["Segunda epístola a los Corintios"],
  "48": ["Epístola a los Gálatas"],
  "49": ["Epístola a los Efesios"],
  "50": ["Epístola a los Filipenses"],
  "51": ["Epístola a los Colosenses"],
  "52": ["Primera epístola a los Tesalonicenses"],
  "53": ["Segunda epístola a los Tesalonicenses"],
  "54": ["Primera epístola a Timoteo"],
  "55": ["Segunda epístola a Timoteo"],
  "56": ["Epístola a Tito"],
  "57": ["Epístola a Filemón"],
  "58": ["Epístola a los Hebreos"],
  "59": ["Epístola de Santiago"],
  "60": ["Primera epístola de Pedro"],
  "61": ["Segunda epístola de Pedro"],
  "62": ["Primera epístola de Juan"],
  "63": ["Segunda epístola de Juan"],
  "64": ["Tercera epístola de Juan"],
  "65": ["Epístola de Judas"],
  "66": ["Apocalipsis"],
};

/** Imágenes relevantes (Wikimedia Commons) por libro prioritario. */
const IMAGE_PLAN = {
  "01": [
    { file: "Archivo:Adam-und-Eva-1513.jpg", caption: "La caída del hombre, por Lucas Cranach el Viejo" },
    { file: "Archivo:Andrea del Sarto 006.jpg", caption: "El sacrificio de Isaac, por Andrea del Sarto" },
  ],
  "02": [
    { file: "Archivo:David Roberts-IsraelitesLeavingEgypt 1828.jpg", caption: "Los israelitas saliendo de Egipto, por David Roberts" },
    { file: "Archivo:Decalogue parchment by Jekuthiel Sofer 1768.jpg", caption: "Decálogo de Jekuthiel Sofer (1768)" },
  ],
  "19": [
    { file: "Archivo:Psałterz florianski1.jpg", caption: "Salterio de San Floriano" },
    { file: "Archivo:Utrecht Psalter (cropped).jpg", caption: "Salterio de Utrecht" },
  ],
  "40": [
    { file: "Archivo:Meister der Ada-Gruppe 002.jpg", caption: "Evangelio de Mateo, códice de la escuela de Ada" },
    { file: "Archivo:KellsFol034rChiRhoMonogram.jpg", caption: "Monograma Chi-Rho del Libro de Kells" },
  ],
  "43": [
    { file: "Archivo:Codexaureus 25.jpg", caption: "Evangelio de Juan, Codex Aureus de Echternach" },
    { file: "Archivo:P52 recto.jpg", caption: "Papiro P52 (recto), fragmento del Evangelio de Juan" },
  ],
  "66": [
    { file: "Archivo:Apokalipsis XVI.jpg", caption: "El Apocalipsis, icono bizantino" },
    { file: "Archivo:Durer Revelation Four Riders.jpg", caption: "Los cuatro jinetes del Apocalipsis, por Alberto Durero" },
  ],
};

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360" role="img" aria-label="Imagen no disponible">
  <rect width="640" height="360" rx="24" fill="#272a33"/>
  <text x="320" y="180" fill="#c4c6d4" font-family="sans-serif" font-size="20" text-anchor="middle">Imagen no disponible</text>
</svg>
`;

/* =========================================================
 * HTML → árbol → Markdown limpio
 * ========================================================= */

const NAMED_ENTITIES = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", ordm: "º", ordf: "ª",
  laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…",
  ndash: "–", mdash: "—", times: "×", middot: "·", bull: "•", deg: "°", copy: "©",
  reg: "®", trade: "™", shy: "", zwnj: "", zwj: "", lrm: "", rlm: "",
};

function decodeEntities(value) {
  return String(value ?? "").replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]+);/g, (m, code) => {
    if (code[0] === "#") {
      const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(n) && n > 0 && n <= 0x10ffff) {
        try {
          return String.fromCodePoint(n);
        } catch {
          return "";
        }
      }
      return "";
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, code) ? NAMED_ENTITIES[code] : m;
  });
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param",
  "source", "track", "wbr",
]);

/** Parser HTML tolerante (sin dependencias) que devuelve un árbol de nodos. */
function parseHtml(html) {
  const root = { tag: "#root", attrs: {}, children: [] };
  const stack = [root];
  const tagRe =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
  let last = 0;
  let m;
  const pushText = (text) => {
    if (!text) return;
    stack[stack.length - 1].children.push({ text });
  };
  while ((m = tagRe.exec(html))) {
    if (m.index > last) pushText(html.slice(last, m.index));
    last = tagRe.lastIndex;
    if (m[0].startsWith("<!--") || m[0].startsWith("<!")) continue;
    if (m[1]) {
      // Etiqueta de cierre: subir hasta la coincidencia (o dejar la pila estable).
      const name = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i -= 1) {
        if (stack[i].tag === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const name = m[2].toLowerCase();
    const rawAttrs = m[3] || "";
    const attrs = {};
    const attrRe = /([a-zA-Z_:][\w:.-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let am;
    while ((am = attrRe.exec(rawAttrs))) {
      attrs[am[1].toLowerCase()] = decodeEntities(am[2] ?? am[3] ?? am[4] ?? "");
    }
    const node = { tag: name, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    const selfClosing = /\/\s*$/.test(rawAttrs) || VOID_TAGS.has(name);
    if (!selfClosing) stack.push(node);
  }
  if (last < html.length) pushText(html.slice(last));
  return root;
}

const DROP_TAGS = new Set([
  "script", "style", "noscript", "template", "table", "figure", "figcaption", "img", "picture",
  "svg", "audio", "video", "link", "meta", "button", "input", "select", "textarea", "iframe",
  "object", "embed", "map", "area", "canvas", "source", "track",
]);

const DROP_CLASSES = [
  /infobox/i, /navbox/i, /vertical-navbox/i, /sidebar/i, /ambox/i, /metadata/i,
  /mw-editsection/i, /mw-references-wrap/i, /reflist/i, /\breferences\b/i, /reference/i,
  /hatnote/i, /dablink/i, /noprint/i, /gallery/i, /\bthumb\b/i, /\btoc\b/i,
  /mw-empty-elt/i, /catlinks/i, /printfooter/i, /mw-authority-control/i,
  /shortdescription/i, /mw-kartographer/i, /\bgeo\b/i, /coordinates/i,
  /mw-indicators/i, /mw-jump-link/i, /mwe-math-element/i, /noviewer/i,
  /mw-file-description/i, /magnify/i, /mw-hidden-catlinks/i, /mw-ext-cite-error/i,
  /navigation-not-searchable/i, /mw-collapsible/i, /plainlinks/i, /mbox-text/i,
];

function shouldDrop(node) {
  if (!node || !node.tag) return false;
  if (DROP_TAGS.has(node.tag)) return true;
  const cls = `${node.attrs?.class || ""} ${node.attrs?.id || ""}`;
  if (node.attrs?.style && /display\s*:\s*none/i.test(node.attrs.style)) return true;
  if (node.attrs?.role === "navigation") return true;
  // <sup class="reference"> son llamadas a notas: se eliminan.
  if (node.tag === "sup" && /reference/i.test(cls)) return true;
  return DROP_CLASSES.some((re) => re.test(cls));
}

function absoluteWikiUrl(href) {
  try {
    const url = new URL(href, "https://es.wikipedia.org/wiki/");
    if (url.hostname === "es.wikipedia.org" || url.hostname === "www.es.wikipedia.org") {
      return `https://es.wikipedia.org${url.pathname}${url.search}`;
    }
    return url.href;
  } catch {
    return "";
  }
}

function cleanUrl(url) {
  return String(url || "").replace(/[)\s]+$/g, "");
}

/** Renderiza contenido inline (negritas, cursivas, enlaces, código). */
function renderInline(nodes) {
  let out = "";
  for (const node of nodes || []) {
    if (node.text !== undefined) {
      out += String(node.text)
        .replace(/[\u200B\uFEFF\u00AD]/g, "")
        .replace(/[\u00A0\s]+/g, " ");
      continue;
    }
    if (shouldDrop(node)) continue;
    const tag = node.tag;
    if (tag === "br") {
      out += "\n";
      continue;
    }
    if (tag === "b" || tag === "strong") {
      const inner = renderInline(node.children).trim();
      out += inner ? `**${inner}**` : "";
      continue;
    }
    if (tag === "i" || tag === "em" || tag === "cite" || tag === "var") {
      const inner = renderInline(node.children).trim();
      out += inner ? `*${inner}*` : "";
      continue;
    }
    if (tag === "code" || tag === "kbd" || tag === "samp") {
      const inner = renderInline(node.children).trim();
      out += inner ? `\`${inner.replace(/`/g, "")}\`` : "";
      continue;
    }
    if (tag === "a") {
      const inner = renderInline(node.children).trim();
      const href = String(node.attrs?.href || "").trim();
      if (!inner) continue;
      if (!href || href.startsWith("#") || /^javascript:/i.test(href)) {
        out += inner;
        continue;
      }
      const url = /^\.{0,2}\//.test(href) ? absoluteWikiUrl(href) : cleanUrl(href);
      if (!url || !/^https?:\/\//i.test(url)) {
        out += inner;
        continue;
      }
      out += `[${inner.replace(/\[/g, "(").replace(/\]/g, ")")}](${cleanUrl(url)})`;
      continue;
    }
    if (tag === "sup" || tag === "sub" || tag === "span" || tag === "small" || tag === "abbr" || tag === "time" || tag === "q" || tag === "mark" || tag === "s" || tag === "u" || tag === "bdi" || tag === "bdo" || tag === "ruby" || tag === "rb" || tag === "rt" || tag === "rp" || tag === "wbr") {
      out += renderInline(node.children);
      continue;
    }
    // Otros elementos inline (desconocidos): se conserva su texto.
    out += renderInline(node.children);
  }
  return out;
}

function renderList(listNode, ordered, depth) {
  const lines = [];
  let index = 0;
  for (const child of listNode.children || []) {
    if (child.text !== undefined) {
      if (child.text.trim()) {
        // Texto suelto dentro de la lista: se añade como ítem simple.
        lines.push(`${"  ".repeat(depth)}${ordered ? `${++index}.` : "-"} ${child.text.replace(/\s+/g, " ").trim()}`);
      }
      continue;
    }
    if (shouldDrop(child)) continue;
    if (child.tag === "li") {
      index += 1;
      const inlineParts = [];
      const nested = [];
      for (const sub of child.children || []) {
        if (sub.tag === "ul" || sub.tag === "ol") nested.push(sub);
        else if (!shouldDrop(sub)) inlineParts.push(sub);
      }
      const text = renderInline(inlineParts).replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
      const marker = ordered ? `${index}.` : "-";
      lines.push(`${"  ".repeat(depth)}${marker} ${text}`.trimEnd());
      for (const sub of nested) {
        const subMd = renderList(sub, sub.tag === "ol", depth + 1);
        if (subMd) lines.push(...subMd.split("\n"));
      }
    } else if (child.tag === "ul" || child.tag === "ol") {
      const subMd = renderList(child, child.tag === "ol", depth + 1);
      if (subMd) lines.push(...subMd.split("\n"));
    }
  }
  return lines.join("\n");
}

/** Convierte una lista de nodos en bloques Markdown. */
function renderBlocks(nodes) {
  let out = "";
  let paragraph = [];

  const flush = () => {
    const text = renderInline(paragraph).replace(/[ \t]+/g, " ").trim();
    paragraph = [];
    if (text) out += `\n\n${text}\n\n`;
  };

  for (const node of nodes || []) {
    if (node.text !== undefined) {
      paragraph.push(node);
      continue;
    }
    if (shouldDrop(node)) continue;
    const tag = node.tag;

    if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
      flush();
      const text = renderInline(node.children).replace(/\s+/g, " ").trim();
      if (!text) continue;
      const level = tag === "h1" || tag === "h2" ? 2 : tag === "h3" ? 3 : 4;
      out += `\n\n${"#".repeat(level)} ${text}\n\n`;
      continue;
    }
    if (tag === "p") {
      flush();
      const text = renderInline(node.children).replace(/[ \t]+/g, " ").trim();
      if (text) out += `\n\n${text}\n\n`;
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      flush();
      const listMd = renderList(node, tag === "ol", 0);
      if (listMd) out += `\n\n${listMd}\n\n`;
      continue;
    }
    if (tag === "dl") {
      flush();
      for (const child of node.children || []) {
        if (child.tag === "dt") {
          const t = renderInline(child.children).trim();
          if (t) out += `\n\n**${t}**\n\n`;
        } else if (child.tag === "dd") {
          const t = renderInline(child.children).trim();
          if (t) out += `\n\n${t}\n\n`;
        }
      }
      continue;
    }
    if (tag === "blockquote") {
      flush();
      const inner = renderBlocks(node.children).trim();
      if (inner) {
        out += `\n\n${inner
          .split("\n")
          .map((line) => (line.trim() ? `> ${line}` : ">"))
          .join("\n")}\n\n`;
      }
      continue;
    }
    if (tag === "pre") {
      flush();
      const text = renderInline(node.children).replace(/[ \t]+/g, " ").trim();
      if (text) out += `\n\n${text}\n\n`;
      continue;
    }
    if (
      tag === "div" || tag === "section" || tag === "main" || tag === "body" || tag === "article" ||
      tag === "center" || tag === "header" || tag === "footer" || tag === "aside" || tag === "nav" ||
      tag === "#root"
    ) {
      flush();
      out += renderBlocks(node.children);
      continue;
    }
    // Elemento inline a nivel de bloque (a, span, b…): va al párrafo actual.
    paragraph.push(node);
  }
  flush();
  return out;
}

function cleanMarkdown(md) {
  let text = String(md || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B\uFEFF\u00AD]/g, "");

  // Plantillas wiki residuales {{...}}: primero une llaves separadas por espacios,
  // luego elimina plantillas balanceadas (varias pasadas por anidamiento) y restos abiertos.
  text = text.replace(/\{\s*\{/g, "{{").replace(/\}\s*\}/g, "}}");
  for (let i = 0; i < 30 && /\{\{[^{}]*\}\}/.test(text); i += 1) {
    text = text.replace(/\{\{[^{}]*\}\}/g, " ");
  }
  text = text.replace(/\{\{[^\n]*/g, " ").replace(/\}\}/g, " ");
  // Referencias y marcas de edición.
  text = text
    .replace(/\[\s*\d+\s*\]/g, "")
    .replace(/\[\s*(?:nota|note)\s+\d+\s*\]/gi, "")
    .replace(/\[\s*cita requerida\s*\]/gi, "")
    .replace(/\[\s*editar(?:\s+(?:código|fuente))?\s*\]/gi, "")
    .replace(/&#91;\s*\d+\s*&#93;/g, "");
  // HTML residual y etiquetas sueltas.
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  text = decodeEntities(text);
  // Líneas de archivo/imagen wiki.
  text = text
    .split("\n")
    .filter((line) => !/^\s*(?:Archivo|File|Imagen|Image|Categoría|Category)\s*:/i.test(line))
    .join("\n");

  text = text
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/^#\s+/gm, "## ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^(?:##\s*)+$/gm, "")
    .trim();
  // Garantiza línea en blanco alrededor de los encabezados.
  text = text.replace(/\n*(#{2,4} [^\n]+)\n*/g, "\n\n$1\n\n");
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  return text;
}

function markdownFromHtml(html) {
  const root = parseHtml(String(html || ""));
  // Contenido principal de Wikimedia si existe; si no, el body completo.
  const body = root.children.find((n) => n.tag === "body") || root;
  const main =
    findFirst(body, (n) => /mw-parser-output/.test(n.attrs?.class || "")) || body;
  return cleanMarkdown(renderBlocks(main.children));
}

function findFirst(node, pred) {
  for (const child of node.children || []) {
    if (!child.tag) continue;
    if (pred(child)) return child;
    const hit = findFirst(child, pred);
    if (hit) return hit;
  }
  return null;
}

/** Texto plano a partir del Markdown, para el campo `extract`. */
function markdownToPlain(md) {
  return String(md || "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/^\d+\.\s+/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* =========================================================
 * API de Wikipedia
 * ========================================================= */

function stripHtml(raw) {
  return decodeEntities(String(raw || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: "json", origin: "*", ...params })}`;
  const res = await fetch(url, { headers: { "user-agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function resolveCandidate(title) {
  const data = await api({
    action: "query",
    prop: "info",
    inprop: "url",
    redirects: "1",
    titles: title,
  });
  const pages = data?.query?.pages || {};
  for (const page of Object.values(pages)) {
    if (page.missing !== undefined || page.invalid !== undefined) continue;
    const t = String(page.title || "");
    if (/desambiguación/i.test(t)) continue;
    return {
      title: t,
      url: page.fullurl || `https://es.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, "_"))}`,
    };
  }
  return null;
}

/** Descarga el artículo completo (HTML sin exintro) desde la API REST de Wikipedia. */
async function fetchFullArticle(title) {
  try {
    const res = await fetch(`${REST_HTML}${encodeURIComponent(title.replace(/ /g, "_"))}`, {
      headers: { "user-agent": UA, accept: "text/html" },
    });
    if (res.ok) {
      const html = await res.text();
      if (html && html.length > 200) return html;
    }
  } catch (err) {
    console.warn(`  aviso REST ${title}: ${err.message}`);
  }
  // Respaldo: action=parse con el texto completo renderizado.
  const data = await api({ action: "parse", page: title, prop: "text", formatversion: "2", redirects: "1" });
  return data?.parse?.text || "";
}

async function searchFallback(query) {
  const data = await api({ action: "query", list: "search", srlimit: "3", srsearch: query });
  for (const hit of data?.query?.search || []) {
    const found = await resolveCandidate(hit.title);
    if (found) return found;
  }
  return null;
}

async function fetchImageInfo(fileTitle) {
  const data = await api({
    action: "query",
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: "720",
    titles: fileTitle,
  });
  const page = Object.values(data?.query?.pages || {})[0];
  if (!page || !page.imageinfo?.[0]) return null;
  return page.imageinfo[0];
}

function extFromMime(mime) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return "jpg";
}

async function downloadImage(ii, filename) {
  const urls = [ii.thumburl, ii.url]
    .filter(Boolean)
    .map((url) => String(url).replace(/^https:\/\/thumb\.wikimedia\.org\//, "https://upload.wikimedia.org/").replace(/\?.*$/, ""));
  for (const url of urls) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA } });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (!buf.length) continue;
      writeFileSync(join(IMAGE_DIR, filename), buf);
      return true;
    } catch (err) {
      console.warn(`  aviso: falló la descarga de ${filename} (${err.message})`);
    }
  }
  return false;
}

async function buildImages(book, bookName, out, creditRows) {
  const plan = IMAGE_PLAN[book.file];
  if (!plan) return;
  const images = [];
  for (let idx = 0; idx < plan.length; idx += 1) {
    const { file: fileTitle, caption } = plan[idx];
    try {
      const ii = await fetchImageInfo(fileTitle);
      if (!ii) {
        console.warn(`  aviso: imagen no encontrada en Commons: ${fileTitle}`);
        images.push({
          src: "/data/intros/images/placeholder.svg",
          alt: `Imagen no disponible: ${bookName}`,
          caption: "Imagen no disponible",
          credit: "Wikipedia (CC BY-SA 4.0)",
        });
        continue;
      }
      const meta = ii.extmetadata || {};
      const author = stripHtml(meta.Artist?.value) || "Wikimedia Commons";
      const license = stripHtml(meta.LicenseShortName?.value) || "CC BY-SA 4.0";
      const filename = `${book.file}-${idx + 1}.${extFromMime(ii.mime)}`;
      const ok = await downloadImage(ii, filename);
      if (!ok) {
        console.warn(`  aviso: usando placeholder para ${filename}`);
        images.push({
          src: "/data/intros/images/placeholder.svg",
          alt: `Imagen no disponible: ${caption}`,
          caption: "Imagen no disponible",
          credit: "Wikipedia (CC BY-SA 4.0)",
        });
        continue;
      }
      const src = `/data/intros/images/${filename}`;
      const alt = caption || bookName;
      const credit = `${author} · ${license} · Wikimedia Commons`;
      images.push({ src, alt, caption, credit });
      creditRows.push({
        filename,
        caption,
        author,
        license,
        commonsTitle: fileTitle.replace(/^Archivo:/, ""),
      });
      console.log(`  IMG ${book.file} ${filename} (${author}, ${license})`);
    } catch (err) {
      console.warn(`  aviso: imagen ${fileTitle}: ${err.message}`);
      images.push({
        src: "/data/intros/images/placeholder.svg",
        alt: `Imagen no disponible: ${caption}`,
        caption: "Imagen no disponible",
        credit: "Wikipedia (CC BY-SA 4.0)",
      });
    }
  }
  out[book.file].images = images;
}

function updateCredits(creditRows) {
  if (!existsSync(CREDITS) || creditRows.length === 0) return;
  const lines = creditRows.map((row) => {
    const commonsUrl = `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(row.commonsTitle.replace(/ /g, "_"))}`;
    return `- \`public/data/intros/images/${row.filename}\` — «${row.caption}». Autor: ${row.author}. Licencia: ${row.license}. [Archivo original](${commonsUrl}).`;
  });
  const block = `<!-- INTRO-IMAGES:START -->
## Imágenes de las introducciones

Las imágenes de \`public/data/intros/images/\` se descargan en el build (\`utils/build-book-intros.mjs\`)
desde la API de Wikipedia en español / **Wikimedia Commons** y se guardan en local para funcionar sin red.
Si una descarga falla, la app muestra un placeholder local (\`placeholder.svg\`).

${lines.join("\n")}
<!-- INTRO-IMAGES:END -->`;
  const current = readFileSync(CREDITS, "utf8").replace(/\r\n/g, "\n");
  const updated = /<!-- INTRO-IMAGES:START -->[\s\S]*?<!-- INTRO-IMAGES:END -->/.test(current)
    ? current.replace(/<!-- INTRO-IMAGES:START -->[\s\S]*?<!-- INTRO-IMAGES:END -->/, block)
    : `${current.trimEnd()}\n\n${block}\n`;
  writeFileSync(CREDITS, updated, "utf8");
}

function hasLocalImages(existingEntry) {
  if (!Array.isArray(existingEntry?.images) || existingEntry.images.length === 0) return false;
  return existingEntry.images.every((img) => {
    if (!img?.src) return false;
    if (img.src === "/data/intros/images/placeholder.svg") return true;
    return existsSync(join(ROOT, "public", img.src.replace(/^\//, "")));
  });
}

async function buildIntroduction(book) {
  const candidates = CANDIDATES[book.file] || [book.bookName];
  let resolved = null;
  for (const title of candidates) {
    try {
      resolved = await resolveCandidate(title);
    } catch (err) {
      console.error(`  error ${book.file} «${title}»: ${err.message}`);
    }
    if (resolved) break;
  }
  if (!resolved) {
    try {
      resolved = await searchFallback(`${candidates[0]} Biblia libro`);
    } catch (err) {
      console.error(`  error búsqueda ${book.file}: ${err.message}`);
    }
  }
  if (!resolved) return null;

  let html = "";
  try {
    html = await fetchFullArticle(resolved.title);
  } catch (err) {
    console.error(`  error ${book.file} artículo «${resolved.title}»: ${err.message}`);
    return null;
  }
  let body = markdownFromHtml(html);
  if (!body || body.length < 100) return null;
  if (/puede referirse a|pueden referirse a|página de desambiguación/i.test(body.slice(0, 500))) {
    console.warn(`  aviso: ${book.file} «${resolved.title}» parece desambiguación; se descarta`);
    return null;
  }
  // H1 único solicitado: "Introducción al {Libro}". El cuerpo nunca lleva H1.
  body = body.replace(/^#\s+/gm, "## ");
  const markdown = `# Introducción al ${book.bookName}\n\n${body}`.trim();
  const extract = markdownToPlain(markdown);
  return {
    title: resolved.title,
    extract,
    markdown,
    url: resolved.url,
    license: "CC BY-SA 4.0",
  };
}

async function main() {
  const books = JSON.parse(readFileSync(INDEX, "utf8"));
  const existing = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
  const out = {};
  const missing = [];
  const creditRows = [];

  mkdirSync(IMAGE_DIR, { recursive: true });
  writeFileSync(join(IMAGE_DIR, "placeholder.svg"), PLACEHOLDER_SVG, "utf8");

  for (const book of books) {
    const built = await buildIntroduction(book);
    if (!built) {
      missing.push(`${book.file} ${book.bookName}`);
      out[book.file] = {
        title: book.bookName,
        missing: true,
        extract: "",
        markdown: "",
        url: `https://es.wikipedia.org/wiki/${encodeURIComponent(book.bookName.replace(/ /g, "_"))}`,
        license: "CC BY-SA 4.0",
      };
      console.warn(`FALTA ${book.file} ${book.bookName}`);
      continue;
    }
    out[book.file] = built;
    if (hasLocalImages(existing[book.file])) {
      out[book.file].images = existing[book.file].images;
    } else {
      await buildImages(book, book.bookName, out, creditRows);
    }
    const headings = (built.markdown.match(/^## /gm) || []).length;
    console.log(
      `OK ${book.file} ${book.bookName} → ${built.title} (${built.markdown.length} car., ${headings} H2, ${out[book.file].images?.length || 0} img)`
    );
  }

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n", "utf8");
  updateCredits(creditRows);
  console.log(`\nGeneradas ${Object.keys(out).length - missing.length}/66 introducciones. Faltantes: ${missing.length}`);
  if (missing.length) console.log("FALTAN:", missing.join(", "));
  if (missing.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
