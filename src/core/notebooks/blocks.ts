/**
 * Sistema de bloques de Notebooks: registro extensible de tipos, creación,
 * normalización defensiva, texto plano/búsqueda, HTML enriquecido seguro y
 * serialización a Markdown.
 *
 * Para añadir un tipo de bloque nuevo basta con registrar su definición en
 * `BLOCK_DEFS` (modelo + texto + Markdown) y su renderizador en la feature de
 * Notebooks; el editor, la persistencia y la búsqueda lo recogen sin cambios.
 */
import { bookByFile, resolveVersion } from "../vault/refs.ts";
import { newBlockId, newId } from "./ids.ts";
import {
  KNOWN_BLOCK_TYPES,
  NOTEBOOK_SCHEMA_VERSION,
  type BibleRefBlock,
  type BlockGroup,
  type ChecklistBlock,
  type ChecklistItem,
  type CommentaryBlock,
  type ImageBlock,
  type KnownBlock,
  type KnownBlockType,
  type ListBlock,
  type NotebookBlock,
  type NotebookDoc,
  type NotebookFolder,
  type QuoteBlock,
  type RichTextBlock,
  type SeparatorBlock,
  type StrongWordBlock,
  type SubtitleBlock,
  type TitleBlock,
  type UnknownBlock,
} from "./types.ts";

/* ---------- Utilidades de cadenas y HTML ---------- */

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeHtmlAttr(value: unknown): string {
  return escapeHtml(value).replace(/`/g, "&#96;");
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asInt(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? parseInt(value, 10) : NaN;
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const ALLOWED_RICH_TAGS = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "strike",
  "del",
  "br",
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "a",
  "mark",
  "span",
  "blockquote",
  "code",
  "hr",
]);

export function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_all, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_all, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/gi, "&");
}

/**
 * Sanea el HTML de un bloque de texto enriquecido con lista blanca de
 * etiquetas: conserva formato básico y enlaces http(s)/mailto; elimina
 * scripts, estilos, atributos peligrosos y etiquetas desconocidas.
 */
export function sanitizeRichHtml(html: string): string {
  const input = String(html ?? "");
  const escapeText = (value: string): string => escapeHtml(decodeEntities(value));
  let out = "";
  let i = 0;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt < 0) {
      out += escapeText(input.slice(i));
      break;
    }
    if (lt > i) out += escapeText(input.slice(i, lt));
    const gt = input.indexOf(">", lt + 1);
    if (gt < 0) {
      out += escapeText(input.slice(lt));
      break;
    }
    const rawTag = input.slice(lt + 1, gt).trim();
    i = gt + 1;
    if (!rawTag || rawTag.startsWith("!") || rawTag.startsWith("?")) continue;
    const closing = rawTag.startsWith("/");
    const body = closing ? rawTag.slice(1).trim() : rawTag;
    const nameMatch = body.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
    if (!nameMatch) continue;
    const tag = nameMatch[1].toLowerCase();
    if (tag === "script" || tag === "style" || tag === "template") {
      const close = input.toLowerCase().indexOf(`</${tag}`, i);
      if (close < 0) break;
      const closeGt = input.indexOf(">", close);
      if (closeGt < 0) break;
      i = closeGt + 1;
      continue;
    }
    if (!ALLOWED_RICH_TAGS.has(tag)) continue;
    if (closing) {
      if (tag !== "br" && tag !== "hr") out += `</${tag}>`;
      continue;
    }
    if (tag === "br") {
      out += "<br>";
      continue;
    }
    if (tag === "hr") {
      out += "<hr>";
      continue;
    }
    if (tag === "a") {
      const hrefMatch = body.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = decodeEntities(hrefMatch ? hrefMatch[1] ?? hrefMatch[2] ?? "" : "").trim();
      if (/^(https?:|mailto:)/i.test(href)) {
        out += `<a href="${escapeHtmlAttr(href)}" target="_blank" rel="noopener noreferrer">`;
      } else {
        out += "<a>";
      }
      continue;
    }
    if (tag === "ul") {
      const classMatch = body.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const cls = (classMatch ? classMatch[1] ?? classMatch[2] ?? "" : "").trim();
      out += cls.split(/\s+/).includes("md-task-list") ? '<ul class="md-task-list">' : "<ul>";
      continue;
    }
    if (tag === "li") {
      const checkedMatch = body.match(/\bdata-checked\s*=\s*(?:"(true|false)"|'(true|false)')/i);
      const checked = checkedMatch ? (checkedMatch[1] ?? checkedMatch[2])?.toLowerCase() : "";
      out += checked === "true" || checked === "false" ? `<li data-checked="${checked}">` : "<li>";
      continue;
    }
    out += `<${tag}>`;
  }
  return out;
}

/** Texto plano legible a partir de HTML enriquecido. */
export function htmlToPlainText(html: string): string {
  const text = String(html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|blockquote|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text)
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Markdown aproximado a partir de HTML enriquecido (exportación y respaldo). */
export function htmlToMarkdown(html: string): string {
  let s = sanitizeRichHtml(html);
  s = s.replace(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/gis, "[$2]($1)");
  s = s.replace(/<a>(.*?)<\/a>/gis, "$1");
  s = s.replace(/<code>(.*?)<\/code>/gis, "`$1`");
  s = s.replace(/<(strong|b)>(.*?)<\/\1>/gis, "**$2**");
  s = s.replace(/<(em|i)>(.*?)<\/\1>/gis, "*$2*");
  s = s.replace(/<(s|strike|del)>(.*?)<\/\1>/gis, "~~$2~~");
  s = s.replace(/<h1>(.*?)<\/h1>/gis, "# $1\n\n");
  s = s.replace(/<h2>(.*?)<\/h2>/gis, "## $1\n\n");
  s = s.replace(/<h3>(.*?)<\/h3>/gis, "### $1\n\n");
  s = s.replace(/<hr\s*\/?>/gi, "\n\n---\n\n");
  s = s.replace(/<blockquote>([\s\S]*?)<\/blockquote>/gi, (_all, inner: string) => {
    const lines = inner
      .replace(/<\/(p|div)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    return `\n\n${lines.map((line) => `> ${line}`).join("\n")}\n\n`;
  });
  s = s.replace(/<ul class="md-task-list">([\s\S]*?)<\/ul>/gi, (_all, inner: string) => {
    const items = [...inner.matchAll(/<li data-checked="(true|false)">(.*?)<\/li>/gis)].map(
      (m) => `- [${m[1] === "true" ? "x" : " "}] ${m[2].replace(/<[^>]+>/g, "")}`
    );
    return `\n${items.join("\n")}\n`;
  });
  s = s.replace(/<ol>([\s\S]*?)<\/ol>/gi, (_all, inner: string) => {
    let n = 0;
    const items = [...inner.matchAll(/<li>(.*?)<\/li>/gis)].map((m) => `${(n += 1)}. ${m[1].replace(/<[^>]+>/g, "")}`);
    return `\n${items.join("\n")}\n`;
  });
  s = s.replace(/<li>(.*?)<\/li>/gis, "- $1\n");
  s = s.replace(/<\/(p|div|blockquote)>/gi, "\n\n");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  return decodeEntities(s)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- Referencias bíblicas ---------- */

export function bibleRefLabelParts(
  bookName: string,
  chapter: number,
  verseStart: number | null,
  verseEnd: number | null
): string {
  const base = `${bookName} ${chapter}`;
  if (verseStart === null || verseStart === undefined) return base;
  const end = verseEnd && verseEnd > verseStart ? `-${verseEnd}` : "";
  return `${base}:${verseStart}${end}`;
}

export function bibleRefLabel(block: Pick<BibleRefBlock, "bookName" | "chapter" | "verseStart" | "verseEnd">): string {
  return bibleRefLabelParts(block.bookName, block.chapter, block.verseStart, block.verseEnd);
}

/* ---------- Registro de bloques ---------- */

export interface BlockDefinition {
  type: KnownBlockType;
  label: string;
  hint: string;
  icon: string;
  group: BlockGroup;
  create(init?: Record<string, unknown>): KnownBlock;
  normalize(raw: Record<string, unknown>): KnownBlock;
}

function normalizeChecklistItems(raw: unknown): ChecklistItem[] {
  const list = Array.isArray(raw) ? raw : [];
  const items: ChecklistItem[] = [];
  for (const entry of list) {
    if (typeof entry === "string") {
      items.push({ id: newId("chk"), text: entry, checked: false });
    } else if (isPlainObject(entry)) {
      items.push({
        id: asString(entry.id) || newId("chk"),
        text: asString(entry.text),
        checked: asBool(entry.checked),
      });
    }
  }
  return items.length ? items : [{ id: newId("chk"), text: "", checked: false }];
}

function normalizeListItems(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const items = list.map((entry) => asString(entry));
  return items.length ? items : [""];
}

const BLOCK_REGISTRY: Record<KnownBlockType, BlockDefinition> = {
  title: {
    type: "title",
    label: "Título",
    hint: "Encabezado principal del cuaderno",
    icon: "title",
    group: "basic",
    create(init) {
      return { id: newBlockId(), type: "title", text: asString(init?.text) };
    },
    normalize(raw) {
      return { id: asString(raw.id) || newBlockId(), type: "title", text: asString(raw.text) };
    },
  },
  subtitle: {
    type: "subtitle",
    label: "Subtítulo",
    hint: "Encabezado secundario",
    icon: "subtitle",
    group: "basic",
    create(init) {
      return { id: newBlockId(), type: "subtitle", text: asString(init?.text) };
    },
    normalize(raw) {
      return { id: asString(raw.id) || newBlockId(), type: "subtitle", text: asString(raw.text) };
    },
  },
  richText: {
    type: "richText",
    label: "Texto",
    hint: "Párrafo con formato",
    icon: "text",
    group: "basic",
    create(init) {
      return { id: newBlockId(), type: "richText", html: sanitizeRichHtml(asString(init?.html)) };
    },
    normalize(raw) {
      return { id: asString(raw.id) || newBlockId(), type: "richText", html: sanitizeRichHtml(asString(raw.html)) };
    },
  },
  bibleRef: {
    type: "bibleRef",
    label: "Referencia bíblica",
    hint: "Versículo o pasaje con traducción",
    icon: "bible",
    group: "bible",
    create(init) {
      const bookFile = asString(init?.bookFile) || "01";
      const bookName = asString(init?.bookName) || bookByFile(bookFile)?.name || bookFile;
      const chapter = Math.max(1, asInt(init?.chapter, 1));
      const verseStart = init?.verseStart === null ? null : Math.max(1, asInt(init?.verseStart, 1));
      const verseEndRaw = init?.verseEnd === null || init?.verseEnd === undefined ? null : Math.max(1, asInt(init?.verseEnd, 0));
      const verseEnd = verseEndRaw && verseStart && verseEndRaw > verseStart ? verseEndRaw : null;
      const versionId = resolveVersion(asString(init?.versionId) || "RV1909")?.code || asString(init?.versionId) || "RV1909";
      return {
        id: newBlockId(),
        type: "bibleRef",
        bookFile,
        bookName,
        chapter,
        verseStart,
        verseEnd,
        versionId,
        text: asString(init?.text),
        label: bibleRefLabelParts(bookName, chapter, verseStart, verseEnd),
      };
    },
    normalize(raw) {
      const bookFile = asString(raw.bookFile) || "01";
      const bookName = asString(raw.bookName) || bookByFile(bookFile)?.name || bookFile;
      const chapter = Math.max(1, asInt(raw.chapter, 1));
      const verseStartRaw = raw.verseStart;
      const verseStart =
        verseStartRaw === null || verseStartRaw === undefined || verseStartRaw === ""
          ? null
          : Math.max(1, asInt(verseStartRaw, 1));
      const verseEndRaw = raw.verseEnd;
      const verseEndNum =
        verseEndRaw === null || verseEndRaw === undefined || verseEndRaw === ""
          ? null
          : Math.max(1, asInt(verseEndRaw, 0));
      const verseEnd = verseEndNum && verseStart && verseEndNum > verseStart ? verseEndNum : null;
      const versionRaw = asString(raw.versionId) || "RV1909";
      const versionId = resolveVersion(versionRaw)?.code || versionRaw;
      return {
        id: asString(raw.id) || newBlockId(),
        type: "bibleRef",
        bookFile,
        bookName,
        chapter,
        verseStart,
        verseEnd,
        versionId,
        text: asString(raw.text),
        label: bibleRefLabelParts(bookName, chapter, verseStart, verseEnd),
      };
    },
  },
  quote: {
    type: "quote",
    label: "Cita",
    hint: "Texto destacado con fuente opcional",
    icon: "quote",
    group: "content",
    create(init) {
      return { id: newBlockId(), type: "quote", text: asString(init?.text), source: asString(init?.source) };
    },
    normalize(raw) {
      return {
        id: asString(raw.id) || newBlockId(),
        type: "quote",
        text: asString(raw.text),
        source: asString(raw.source),
      };
    },
  },
  image: {
    type: "image",
    label: "Imagen",
    hint: "Imagen local con pie opcional",
    icon: "image",
    group: "content",
    create(init) {
      return {
        id: newBlockId(),
        type: "image",
        src: asString(init?.src),
        alt: asString(init?.alt),
        caption: asString(init?.caption),
      };
    },
    normalize(raw) {
      return {
        id: asString(raw.id) || newBlockId(),
        type: "image",
        src: asString(raw.src),
        alt: asString(raw.alt),
        caption: asString(raw.caption),
      };
    },
  },
  list: {
    type: "list",
    label: "Lista",
    hint: "Lista con viñetas o numerada",
    icon: "list",
    group: "content",
    create(init) {
      return {
        id: newBlockId(),
        type: "list",
        ordered: asBool(init?.ordered),
        items: normalizeListItems(init?.items),
      };
    },
    normalize(raw) {
      return {
        id: asString(raw.id) || newBlockId(),
        type: "list",
        ordered: asBool(raw.ordered),
        items: normalizeListItems(raw.items),
      };
    },
  },
  checklist: {
    type: "checklist",
    label: "Checklist",
    hint: "Lista de tareas marcables",
    icon: "checklist",
    group: "content",
    create(init) {
      return {
        id: newBlockId(),
        type: "checklist",
        items: normalizeChecklistItems(init?.items),
      };
    },
    normalize(raw) {
      return {
        id: asString(raw.id) || newBlockId(),
        type: "checklist",
        items: normalizeChecklistItems(raw.items),
      };
    },
  },
  separator: {
    type: "separator",
    label: "Separador",
    hint: "Línea divisoria",
    icon: "separator",
    group: "structure",
    create() {
      return { id: newBlockId(), type: "separator" };
    },
    normalize(raw) {
      return { id: asString(raw.id) || newBlockId(), type: "separator" };
    },
  },
  commentary: {
    type: "commentary",
    label: "Comentario bíblico",
    hint: "Comentario de un versículo",
    icon: "commentary",
    group: "bible",
    create(init) {
      const bookFile = asString(init?.bookFile) || "01";
      const bookName = asString(init?.bookName) || bookByFile(bookFile)?.name || bookFile;
      const chapter = Math.max(1, asInt(init?.chapter, 1));
      const verse = Math.max(1, asInt(init?.verse, 1));
      return {
        id: newBlockId(),
        type: "commentary",
        bookFile,
        bookName,
        chapter,
        verse,
        label: asString(init?.label) || bibleRefLabelParts(bookName, chapter, verse, null),
        era: asString(init?.era),
        eraName: asString(init?.eraName),
        author: asString(init?.author),
        work: asString(init?.work),
        ref: asString(init?.ref),
        key: asString(init?.key),
        html: sanitizeRichHtml(asString(init?.html)),
      };
    },
    normalize(raw) {
      const bookFile = asString(raw.bookFile) || "01";
      const bookName = asString(raw.bookName) || bookByFile(bookFile)?.name || bookFile;
      const chapter = Math.max(1, asInt(raw.chapter, 1));
      const verse = Math.max(1, asInt(raw.verse, 1));
      return {
        id: asString(raw.id) || newBlockId(),
        type: "commentary",
        bookFile,
        bookName,
        chapter,
        verse,
        label: asString(raw.label) || bibleRefLabelParts(bookName, chapter, verse, null),
        era: asString(raw.era),
        eraName: asString(raw.eraName),
        author: asString(raw.author),
        work: asString(raw.work),
        ref: asString(raw.ref),
        key: asString(raw.key),
        html: sanitizeRichHtml(asString(raw.html)),
      };
    },
  },
  strongWord: {
    type: "strongWord",
    label: "Ficha Strong",
    hint: "Léxico Strong de una palabra",
    icon: "strong",
    group: "bible",
    create(init) {
      const bookFile = asString(init?.bookFile);
      const bookName = asString(init?.bookName) || (bookFile ? bookByFile(bookFile)?.name || bookFile : "");
      const chapter = Math.max(0, asInt(init?.chapter, 0));
      const verse = Math.max(0, asInt(init?.verse, 0));
      const strongs = asString(init?.strongs);
      return {
        id: newBlockId(),
        type: "strongWord",
        strongs,
        lemma: asString(init?.lemma),
        translit: asString(init?.translit),
        gloss: asString(init?.gloss),
        definition: asString(init?.definition),
        morph: asString(init?.morph),
        pos: asString(init?.pos),
        phonetic: asString(init?.phonetic),
        origin: asString(init?.origin),
        usage: asString(init?.usage),
        lang: asString(init?.lang),
        source: asString(init?.source),
        word: asString(init?.word),
        translitWord: asString(init?.translitWord),
        bookFile,
        bookName,
        chapter,
        verse,
        versionId: asString(init?.versionId) || "RV1909",
        refLabel:
          asString(init?.refLabel) ||
          (bookName && chapter > 0 ? bibleRefLabelParts(bookName, chapter, verse > 0 ? verse : null, null) : ""),
      };
    },
    normalize(raw) {
      const bookFile = asString(raw.bookFile);
      const bookName = asString(raw.bookName) || (bookFile ? bookByFile(bookFile)?.name || bookFile : "");
      const chapter = Math.max(0, asInt(raw.chapter, 0));
      const verse = Math.max(0, asInt(raw.verse, 0));
      return {
        id: asString(raw.id) || newBlockId(),
        type: "strongWord",
        strongs: asString(raw.strongs),
        lemma: asString(raw.lemma),
        translit: asString(raw.translit),
        gloss: asString(raw.gloss),
        definition: asString(raw.definition),
        morph: asString(raw.morph),
        pos: asString(raw.pos),
        phonetic: asString(raw.phonetic),
        origin: asString(raw.origin),
        usage: asString(raw.usage),
        lang: asString(raw.lang),
        source: asString(raw.source),
        word: asString(raw.word),
        translitWord: asString(raw.translitWord),
        bookFile,
        bookName,
        chapter,
        verse,
        versionId: asString(raw.versionId) || "RV1909",
        refLabel:
          asString(raw.refLabel) ||
          (bookName && chapter > 0 ? bibleRefLabelParts(bookName, chapter, verse > 0 ? verse : null, null) : ""),
      };
    },
  },
};

export const BLOCK_DEFS: Record<KnownBlockType, BlockDefinition> = BLOCK_REGISTRY;

export const BLOCK_TYPE_ORDER: KnownBlockType[] = [...KNOWN_BLOCK_TYPES];

export function isKnownBlockType(type: string): type is KnownBlockType {
  return (KNOWN_BLOCK_TYPES as readonly string[]).includes(type);
}

export function blockDefinition(type: KnownBlockType): BlockDefinition {
  return BLOCK_REGISTRY[type];
}

export function createBlock(type: KnownBlockType, init?: Record<string, unknown>): KnownBlock {
  return BLOCK_REGISTRY[type].create(init);
}

/** Normaliza un bloque arbitrario. Los tipos desconocidos se conservan íntegros. */
export function normalizeBlock(raw: unknown): NotebookBlock | null {
  if (!isPlainObject(raw)) return null;
  const type = asString(raw.type).trim();
  if (!type) return null;
  const id = asString(raw.id) || newBlockId();
  if (isKnownBlockType(type)) {
    return BLOCK_REGISTRY[type].normalize({ ...raw, id, type });
  }
  const copy: UnknownBlock = { ...raw, id, type };
  return copy;
}

export function normalizeBlocks(raw: unknown): NotebookBlock[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: NotebookBlock[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const block = normalizeBlock(item);
    if (!block) continue;
    if (seen.has(block.id)) block.id = newBlockId();
    seen.add(block.id);
    out.push(block);
  }
  return out;
}

/** Copia profunda de un bloque con identificadores nuevos (duplicar). */
export function duplicateBlock(block: NotebookBlock): NotebookBlock {
  const copy = JSON.parse(JSON.stringify(block)) as NotebookBlock;
  copy.id = newBlockId();
  if (copy.type === "checklist") {
    const checklist = copy as ChecklistBlock;
    checklist.items = checklist.items.map((item) => ({ ...item, id: newId("chk") }));
  }
  return copy;
}

/* ---------- Texto plano, búsqueda y Markdown ---------- */

function unknownStrings(value: unknown, depth: number, out: string[]): void {
  if (depth > 3 || out.length > 80) return;
  if (typeof value === "string") {
    const clean = value.trim();
    if (clean && clean.length <= 4000) out.push(clean);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) unknownStrings(item, depth + 1, out);
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (key === "id" || key === "type" || key === "src") continue;
      unknownStrings(item, depth + 1, out);
    }
  }
}

export function blockPlainText(block: NotebookBlock): string {
  switch (block.type) {
    case "title":
    case "subtitle":
      return (block as TitleBlock | SubtitleBlock).text.trim();
    case "richText":
      return htmlToPlainText((block as RichTextBlock).html);
    case "bibleRef": {
      const b = block as BibleRefBlock;
      const label = b.label || bibleRefLabel(b);
      const text = b.text.trim();
      return `${label} (${b.versionId})${text ? ` ${text}` : ""}`.trim();
    }
    case "quote": {
      const b = block as QuoteBlock;
      return `${b.text.trim()}${b.source.trim() ? ` — ${b.source.trim()}` : ""}`.trim();
    }
    case "image": {
      const b = block as ImageBlock;
      return [b.caption.trim(), b.alt.trim()].filter(Boolean).join(" ");
    }
    case "list":
      return (block as ListBlock).items.map((item) => item.trim()).filter(Boolean).join(" ");
    case "checklist":
      return (block as ChecklistBlock).items
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join(" ");
    case "commentary": {
      const b = block as CommentaryBlock;
      const author = b.author.trim();
      const head = `${b.label}${author ? ` — ${author}` : ""}${b.work.trim() ? ` (${b.work.trim()})` : ""}`;
      const body = htmlToPlainText(b.html);
      return `${head}${body ? ` ${body}` : ""}`.trim();
    }
    case "strongWord": {
      const b = block as StrongWordBlock;
      const parts = [
        b.strongs,
        b.lemma,
        b.translit,
        b.gloss,
        b.word && b.translitWord ? `${b.word} (${b.translitWord})` : b.word,
        b.refLabel,
        b.definition,
      ];
      return parts.map((p) => p.trim()).filter(Boolean).join(" ");
    }
    case "separator":
      return "";
    default: {
      const strings: string[] = [];
      unknownStrings(block, 0, strings);
      return strings.join(" ").trim();
    }
  }
}

export function blockSearchText(block: NotebookBlock): string {
  const base = blockPlainText(block);
  if (block.type === "bibleRef") {
    const b = block as BibleRefBlock;
    return `${base} ${b.bookName} ${b.chapter}:${b.verseStart ?? ""} ${b.versionId}`.trim();
  }
  if (block.type === "checklist") {
    const done = (block as ChecklistBlock).items.some((i) => i.checked) ? "hecho" : "";
    return `${base} ${done}`.trim();
  }
  if (block.type === "commentary") {
    const b = block as CommentaryBlock;
    return `${base} ${b.bookName} ${b.chapter}:${b.verse} ${b.eraName} ${b.work}`.trim();
  }
  if (block.type === "strongWord") {
    const b = block as StrongWordBlock;
    return `${base} ${b.bookName} ${b.chapter}:${b.verse} ${b.morph} ${b.pos}`.trim();
  }
  return base;
}

function prefixLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

export function blockToMarkdown(block: NotebookBlock): string {
  switch (block.type) {
    case "title":
      return `# ${(block as TitleBlock).text.trim()}`;
    case "subtitle":
      return `## ${(block as SubtitleBlock).text.trim()}`;
    case "richText":
      return htmlToMarkdown((block as RichTextBlock).html);
    case "bibleRef": {
      const b = block as BibleRefBlock;
      const label = b.label || bibleRefLabel(b);
      const header = `${label} (${b.versionId})`;
      return b.text.trim() ? `> ${b.text.trim()}\n>\n> — ${header}` : `> ${header}`;
    }
    case "quote": {
      const b = block as QuoteBlock;
      const text = b.text.trim() ? prefixLines(b.text.trim(), "> ") : ">";
      return b.source.trim() ? `${text}\n>\n> — ${b.source.trim()}` : text;
    }
    case "image": {
      const b = block as ImageBlock;
      if (!b.src) return b.caption.trim() ? `_${b.caption.trim()}_` : "";
      const alt = b.alt.trim() || b.caption.trim() || "Imagen";
      const md = `![${alt}](${b.src})`;
      return b.caption.trim() ? `${md}\n\n_${b.caption.trim()}_` : md;
    }
    case "list": {
      const b = block as ListBlock;
      return b.items
        .map((item, index) => `${b.ordered ? `${index + 1}.` : "-"} ${item.trim()}`)
        .join("\n");
    }
    case "checklist": {
      const b = block as ChecklistBlock;
      return b.items.map((item) => `- [${item.checked ? "x" : " "}] ${item.text.trim()}`).join("\n");
    }
    case "commentary": {
      const b = block as CommentaryBlock;
      const byline = [b.author.trim(), b.work.trim()].filter(Boolean).join(" — ");
      const body = htmlToMarkdown(b.html);
      const quoted = body ? prefixLines(body, "> ") : ">";
      const head = `${b.label}${b.eraName.trim() ? ` · ${b.eraName.trim()}` : ""}`;
      return `> **${head}**${byline ? `\n> *${byline}*` : ""}\n>\n${quoted}`;
    }
    case "strongWord": {
      const b = block as StrongWordBlock;
      const title = [b.strongs, b.lemma, b.translit ? `(${b.translit})` : ""].filter(Boolean).join(" ");
      const lines: string[] = [];
      if (title) lines.push(`### ${title}`);
      if (b.gloss.trim()) lines.push(`**${b.gloss.trim()}**`);
      if (b.definition.trim()) lines.push(b.definition.trim());
      const meta = [b.word ? `«${b.word}»` : "", b.refLabel].filter(Boolean).join(" · ");
      if (meta) lines.push(`_${meta}_`);
      return lines.join("\n\n");
    }
    case "separator":
      return "---";
    default:
      return blockPlainText(block);
  }
}

export function blocksToMarkdown(blocks: NotebookBlock[]): string {
  return blocks
    .map(blockToMarkdown)
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
}

export function blocksToPlainText(blocks: NotebookBlock[]): string {
  return blocks
    .map(blockPlainText)
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n");
}

/* ---------- Documento y carpeta ---------- */

export const NOTEBOOK_TONES = ["tone-1", "tone-2", "tone-3", "tone-4"] as const;

function pickTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return NOTEBOOK_TONES[hash % NOTEBOOK_TONES.length];
}

export function normalizeTone(raw: unknown, seed: string): string {
  const value = asString(raw);
  return (NOTEBOOK_TONES as readonly string[]).includes(value) ? value : pickTone(seed);
}

function isoOrNow(raw: unknown): string {
  const value = asString(raw);
  if (value && !Number.isNaN(Date.parse(value))) return value;
  return new Date().toISOString();
}

export function normalizeNotebook(raw: unknown): NotebookDoc | null {
  if (!isPlainObject(raw)) return null;
  const id = asString(raw.id).trim();
  if (!id) return null;
  const blocks = normalizeBlocks(raw.blocks);
  const firstTitle = blocks.find((b) => b.type === "title") as TitleBlock | undefined;
  const titleRaw = asString(raw.title).trim();
  const title = titleRaw || (firstTitle?.text.trim() ?? "");
  const folderRaw = raw.folderId;
  const folderId = typeof folderRaw === "string" && folderRaw.trim() ? folderRaw.trim() : null;
  const createdAt = isoOrNow(raw.createdAt);
  const updatedAt = isoOrNow(raw.updatedAt);
  return {
    id,
    schemaVersion: Math.max(NOTEBOOK_SCHEMA_VERSION, asInt(raw.schemaVersion, NOTEBOOK_SCHEMA_VERSION)),
    title,
    description: asString(raw.description),
    folderId,
    blocks,
    cover: normalizeTone(raw.cover, id),
    createdAt,
    updatedAt,
  };
}

export function normalizeFolder(raw: unknown): NotebookFolder | null {
  if (!isPlainObject(raw)) return null;
  const id = asString(raw.id).trim();
  if (!id) return null;
  const name = asString(raw.name).trim() || "Carpeta sin título";
  return {
    id,
    name,
    createdAt: isoOrNow(raw.createdAt),
    updatedAt: isoOrNow(raw.updatedAt),
  };
}

/** Título visible de un cuaderno: primer bloque de título o `title` del documento. */
export function notebookDisplayTitle(doc: Pick<NotebookDoc, "title" | "blocks">): string {
  const titleBlock = doc.blocks.find((b) => b.type === "title") as TitleBlock | undefined;
  const fromBlock = titleBlock?.text.trim() ?? "";
  const explicit = String(doc.title ?? "").trim();
  return fromBlock || explicit || "Cuaderno sin título";
}

/** Actualiza el título del documento (y su primer bloque de título si existe). */
export function setNotebookTitle(doc: NotebookDoc, title: string): void {
  const clean = title.trim();
  const titleBlock = doc.blocks.find((b) => b.type === "title") as TitleBlock | undefined;
  if (titleBlock) titleBlock.text = clean;
  doc.title = clean;
}

/** Sincroniza `doc.title` con el primer bloque de título tras editar bloques. */
export function syncNotebookTitle(doc: NotebookDoc): void {
  const titleBlock = doc.blocks.find((b) => b.type === "title") as TitleBlock | undefined;
  if (titleBlock) doc.title = titleBlock.text.trim();
}

export function notebookExcerpt(doc: NotebookDoc, max = 120): string {
  for (const block of doc.blocks) {
    if (block.type === "title") continue;
    const text = blockPlainText(block).replace(/\s+/g, " ").trim();
    if (text) return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
  const description = doc.description.replace(/\s+/g, " ").trim();
  if (description) return description.length > max ? `${description.slice(0, max - 1)}…` : description;
  return "";
}

export function notebookSearchText(doc: NotebookDoc): string {
  return [
    notebookDisplayTitle(doc),
    doc.title,
    doc.description,
    ...doc.blocks.map(blockSearchText),
  ]
    .filter(Boolean)
    .join(" ");
}

export function cloneBlocks(blocks: NotebookBlock[]): NotebookBlock[] {
  return JSON.parse(JSON.stringify(blocks)) as NotebookBlock[];
}

export function cloneNotebook(doc: NotebookDoc): NotebookDoc {
  return {
    ...doc,
    blocks: cloneBlocks(doc.blocks),
  };
}

export { newBlockId };
