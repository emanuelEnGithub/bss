/**
 * Markdown del vault Obsidian bíblico: frontmatter YAML, #tags, wikilinks [[…]],
 * embeds ![[…]] y render seguro a HTML (sin dependencias ni innerHTML de usuario).
 *
 * Tipos de wikilink:
 *   [[Gn 1:1]] / [[Gn 1]] / [[Génesis 1:1]]   → referencia bíblica (type "ref")
 *   [[@RV1909]]                               → versión de la Biblia (type "version")
 *   [[π:H0430G]]                              → código Strong (type "strong")
 *   [[Título de nota]]                        → otra nota (type "note")
 *
 * Embeds: ![[Gn 1:1|BES]] usa el alias como versión; ![[Gn 1]] muestra el capítulo.
 */
import { canonicalStrongCode } from "../interlinear.ts";
import { formatRefLabel, parseRefTarget, resolveVersion } from "./refs.ts";

export type VaultLinkType = "ref" | "strong" | "version" | "note";

export interface ParsedLink {
  /** Texto literal: "[[Gn 1:1]]" o "![[Gn 1:1|BES]]". */
  raw: string;
  /** Contenido interno sin corchetes: "Gn 1:1|BES". */
  inner: string;
  embed: boolean;
  type: VaultLinkType;
  /** Clave canónica: "Gn 1:1", "RV1909", "H0430G" o título de nota. */
  key: string;
  /** Texto tras "|" (alias o versión del embed). */
  alias?: string;
}

export interface Frontmatter {
  title?: string;
  ref?: string;
  tags?: string[];
}

export interface NoteForExport {
  title: string;
  bodyMd: string;
  ref?: string;
  tags: string[];
}

export interface RenderMarkdownOptions {
  /** HTML para un wikilink normal [[…]]. */
  linkHtml?: (link: ParsedLink) => string;
  /** HTML ya resuelto para un embed ![[…]]. Si falta, se muestra como enlace. */
  embedHtml?: (link: ParsedLink) => string;
}

/* ---------- Escapado ---------- */

export function escapeMdHtml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ---------- Frontmatter ---------- */

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    const inner = v.slice(1, -1);
    return v.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
  }
  return v;
}

function parseTagList(value: string): string[] {
  const v = value.trim().replace(/^\[/, "").replace(/\]$/, "");
  return v
    .split(",")
    .map((t) => unquote(t).replace(/^#/, "").trim().toLowerCase())
    .filter(Boolean);
}

/** Separa frontmatter YAML (title, ref, tags) del cuerpo Markdown. */
export function parseFrontmatter(raw: string): { frontmatter: Frontmatter; body: string } {
  const text = String(raw ?? "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  if (lines.length < 3 || lines[0].trim() !== "---") return { frontmatter: {}, body: text };
  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) return { frontmatter: {}, body: text };

  const fm: Frontmatter = {};
  const fmLines = lines.slice(1, endIdx);
  for (let i = 0; i < fmLines.length; i++) {
    const m = fmLines[i].match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "tags") {
      const tags: string[] = [];
      if (value) {
        tags.push(...parseTagList(value));
      } else {
        // Lista YAML en bloque: "  - estudio"
        for (let j = i + 1; j < fmLines.length; j++) {
          const item = fmLines[j].match(/^\s+-\s+(.*)$/);
          if (!item) break;
          const tag = unquote(item[1]).replace(/^#/, "").trim().toLowerCase();
          if (tag) tags.push(tag);
          i = j;
        }
      }
      fm.tags = Array.from(new Set(tags));
      continue;
    }
    if (key === "title") fm.title = unquote(value);
    else if (key === "ref") fm.ref = unquote(value);
  }

  const body = lines.slice(endIdx + 1).join("\n").replace(/^\n+/, "");
  return { frontmatter: fm, body };
}

function yamlScalar(value: string): string {
  const v = String(value ?? "");
  if (/^[\p{L}\p{N}_/.-]+$/u.test(v)) return v;
  return JSON.stringify(v);
}

/** Genera el .md exportable de una nota con frontmatter YAML (title, ref, tags). */
export function noteToMarkdown(note: NoteForExport): string {
  const lines = ["---", `title: ${yamlScalar(note.title || "Sin título")}`];
  if (note.ref && note.ref.trim()) lines.push(`ref: ${yamlScalar(note.ref.trim())}`);
  const tags = (note.tags || []).map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
  lines.push(`tags: [${tags.map(yamlScalar).join(", ")}]`);
  lines.push("---", "", String(note.bodyMd ?? "").replace(/\s+$/, ""));
  return lines.join("\n") + "\n";
}

/* ---------- Wikilinks y embeds ---------- */

/** Clasifica el interior de un wikilink ("Gn 1:1|alias", "@RV1909", "π:H0430G", "Nota"). */
export function parseLinkInner(inner: string, embed = false): ParsedLink | null {
  const rawInner = String(inner ?? "");
  const pipe = rawInner.indexOf("|");
  const target = (pipe >= 0 ? rawInner.slice(0, pipe) : rawInner).trim();
  const alias = pipe >= 0 ? rawInner.slice(pipe + 1).trim() : "";
  if (!target) return null;
  const base = {
    raw: `${embed ? "!" : ""}[[${rawInner}]]`,
    inner: rawInner,
    embed,
    ...(alias ? { alias } : {}),
  };

  if (target.startsWith("@")) {
    const version = resolveVersion(target);
    const code = version ? version.code : target.replace(/^@+/, "").trim().toUpperCase();
    return { ...base, type: "version", key: code };
  }
  if (target.startsWith("π")) {
    const codeRaw = target.replace(/^π\s*:?\s*/, "");
    return { ...base, type: "strong", key: canonicalStrongCode(codeRaw) };
  }
  const ref = parseRefTarget(target);
  if (ref) return { ...base, type: "ref", key: formatRefLabel(ref) };
  return { ...base, type: "note", key: target };
}

const WIKILINK_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;

/** Todos los wikilinks y embeds de un Markdown, en orden de aparición. */
export function parseLinks(bodyMd: string): ParsedLink[] {
  const text = stripCode(bodyMd);
  const out: ParsedLink[] = [];
  WIKILINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WIKILINK_RE.exec(text))) {
    const link = parseLinkInner(m[2], m[1] === "!");
    if (link) out.push(link);
  }
  return out;
}

/** Texto visible de un wikilink: alias si existe; si no, la clave. */
export function linkDisplayText(link: ParsedLink): string {
  if (link.alias && !(link.embed && link.type === "ref")) return link.alias;
  if (link.type === "version") return `@${link.key}`;
  if (link.type === "strong") return `π:${link.key}`;
  return link.key;
}

/* ---------- Tags ---------- */

function stripCode(md: string): string {
  return String(md ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ");
}

const TAG_RE = /(^|[\s(\[])#([\p{L}\p{N}_/-]+)/gu;

/** Etiquetas #tag usadas en el cuerpo (sin código). Devuelve tags en minúsculas y sin duplicados. */
export function extractTags(bodyMd: string): string[] {
  const text = stripCode(bodyMd);
  const tags = new Set<string>();
  TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(text))) {
    const tag = m[2].toLowerCase();
    if (/^\d+$/.test(tag)) continue; // Obsidian no admite etiquetas solo numéricas
    tags.add(tag);
  }
  return [...tags];
}

/* ---------- Título y texto plano ---------- */

/** Título derivado del cuerpo: primer encabezado # o primera línea con texto. */
export function deriveTitle(bodyMd: string): string {
  const text = String(bodyMd ?? "").replace(/\r\n?/g, "\n");
  const heading = text.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m);
  if (heading) return heading[1].replace(/[*_`~]/g, "").trim().slice(0, 80);
  for (const line of text.split("\n")) {
    const clean = line
      .replace(/^\s*(?:[-*+]|\d+\.|>)\s*/, "")
      .replace(/!?\[\[([^\[\]]+?)\]\]/g, (_all, inner: string) => {
        const pipe = inner.indexOf("|");
        return pipe >= 0 ? inner.slice(pipe + 1) : inner;
      })
      .replace(/[*_`~]/g, "")
      .trim();
    if (clean) return clean.slice(0, 80);
  }
  return "";
}

/** Texto plano para búsqueda y extractos. */
export function plainTextFromMarkdown(md: string): string {
  const { body } = parseFrontmatter(md);
  return body
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[\[([^\[\]]+?)\]\]/g, (_all, inner: string) => {
      const pipe = inner.indexOf("|");
      return pipe >= 0 ? inner.slice(pipe + 1) : inner;
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*([-*_]\s*){3,}$/gm, " ")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- Render Markdown → HTML ---------- */

function inlineMarkdown(text: string, opts: RenderMarkdownOptions): string {
  const tokens: string[] = [];
  const put = (html: string): string => {
    tokens.push(html);
    return `\u0000${tokens.length - 1}\u0000`;
  };

  let s = text;

  // Código en línea
  s = s.replace(/`([^`\n]+)`/g, (_all, code: string) => put(`<code class="md-inline-code">${escapeMdHtml(code)}</code>`));

  // Embeds y wikilinks
  s = s.replace(WIKILINK_RE, (_all, bang: string, inner: string) => {
    const link = parseLinkInner(inner, bang === "!");
    if (!link) return _all;
    if (link.embed) {
      return put(opts.embedHtml ? opts.embedHtml(link) : linkHtml(link, opts));
    }
    return put(linkHtml(link, opts));
  });

  // Enlaces Markdown [texto](https://…)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_all, label: string, url: string) =>
    put(`<a class="md-link" href="${escapeMdHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeMdHtml(label)}</a>`)
  );

  s = escapeMdHtml(s);
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  s = s.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w_])_([^_\n]+)_(?=[^\w_]|$)/g, "$1<em>$2</em>");
  s = s.replace(/\n/g, "<br>");
  s = s.replace(/\u0000(\d+)\u0000/g, (_all, i: string) => tokens[parseInt(i, 10)] ?? "");
  return s;
}

function linkHtml(link: ParsedLink, opts: RenderMarkdownOptions): string {
  if (opts.linkHtml) return opts.linkHtml(link);
  return `<span class="wikilink">${escapeMdHtml(linkDisplayText(link))}</span>`;
}

/**
 * Renderiza Markdown a HTML seguro. Soporta encabezados, listas, citas, código,
 * hr, énfasis, enlaces http(s), wikilinks y embeds resueltos por el llamador.
 */
export function renderMarkdown(md: string, opts: RenderMarkdownOptions = {}): string {
  const { body } = parseFrontmatter(md);
  const codeBlocks: string[] = [];
  const protectedText = body
    .replace(/\r\n?/g, "\n")
    .replace(/^```([^\n`]*)\n([\s\S]*?)^```[ \t]*$/gm, (_all, _lang: string, code: string) => {
      codeBlocks.push(`<pre class="md-code"><code>${escapeMdHtml(code.replace(/\n$/, ""))}</code></pre>`);
      return `\n\u0000CODE${codeBlocks.length - 1}\u0000\n`;
    });

  const lines = protectedText.split("\n");
  const out: string[] = [];
  let i = 0;
  const isBlockStart = (line: string): boolean =>
    /^\s{0,3}#{1,6}\s+/.test(line) ||
    /^\s*(?:[-*+]|\d+\.)\s+/.test(line) ||
    /^\s{0,3}>\s?/.test(line) ||
    /^\s*!\[\[[^\[\]]+?\]\]\s*$/.test(line) ||
    /^\s*([-*_]\s*){3,}$/.test(line) ||
    /^\u0000CODE\d+\u0000\s*$/.test(line);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const codeMatch = line.match(/^\u0000CODE(\d+)\u0000\s*$/);
    if (codeMatch) {
      out.push(codeBlocks[parseInt(codeMatch[1], 10)] ?? "");
      i++;
      continue;
    }

    const embedLine = line.match(/^\s*!\[\[([^\[\]]+?)\]\]\s*$/);
    if (embedLine) {
      const link = parseLinkInner(embedLine[1], true);
      if (link) out.push(`<div class="md-embed-block">${opts.embedHtml ? opts.embedHtml(link) : linkHtml(link, opts)}</div>`);
      i++;
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level} class="md-h md-h${level}">${inlineMarkdown(heading[2], opts)}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*([-*_]\s*){3,}$/.test(line)) {
      out.push("<hr class=\"md-hr\">");
      i++;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i++;
      }
      out.push(`<blockquote class="md-quote">${inlineMarkdown(quote.join("\n"), opts)}</blockquote>`);
      continue;
    }

    const listMatch = line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.*)$/);
    if (listMatch) {
      const ordered = Boolean(listMatch[2]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*(?:([-*+])|(\d+)\.)\s+(.*)$/);
        if (!m || Boolean(m[2]) !== ordered) break;
        items.push(`<li>${inlineMarkdown(m[3], opts)}</li>`);
        i++;
      }
      out.push(ordered ? `<ol class="md-list">${items.join("")}</ol>` : `<ul class="md-list">${items.join("")}</ul>`);
      continue;
    }

    // Párrafo: líneas consecutivas hasta una línea vacía o inicio de bloque.
    const para: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    out.push(`<p class="md-p">${inlineMarkdown(para.join("\n"), opts)}</p>`);
  }

  return out.join("\n");
}

/** Nombre de archivo seguro para exportar una nota. */
export function slugify(title: string): string {
  const slug = String(title ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "nota";
}
