/**
 * Markdown en tiempo real para Notebooks (estilo Obsidian Live Preview):
 *
 * - Funciones puras (sin DOM) para parsear y renderizar líneas Markdown,
 *   convertir entre Markdown y HTML enriquecido y aplicar comandos de formato.
 * - Editor `contenteditable` por líneas (`createLiveMarkdownEditor`): cada
 *   línea conserva el texto fuente Markdown en el DOM; los marcadores se
 *   atenúan en la línea activa y se ocultan en el resto, mientras el formato
 *   (títulos, negrita, cursiva, tachado, código, citas, listas, checklists,
 *   enlaces y wikilinks) se aplica en el sitio mientras se escribe.
 *
 * Sin dependencias externas: el texto fuente sigue siendo editable y se guarda
 * en Markdown (notas) o en HTML enriquecido saneado (bloques de cuaderno).
 */
import { decodeEntities } from "../../core/notebooks/blocks.ts";
import { linkDisplayText, parseLinkInner, type ParsedLink } from "../../core/vault/markdown.ts";

/* ==========================================================================
   Utilidades de escapado
   ========================================================================== */

function escHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escAttr(value: string): string {
  return escHtml(value).replace(/`/g, "&#96;");
}

function normalizedText(text: string): string {
  return String(text ?? "").replace(/\u00a0/g, " ");
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
}

/* ==========================================================================
   Parseo de líneas Markdown (puro)
   ========================================================================== */

export type MarkdownLineKind = "p" | "h1" | "h2" | "h3" | "quote" | "ul" | "ol" | "task" | "hr";

export interface MarkdownLineInfo {
  kind: MarkdownLineKind;
  /** Marcador inicial literal (p. ej. "# ", "- ", "1. ", "> ", "- [ ] "). */
  prefix: string;
  /** Contenido de la línea sin el marcador inicial. */
  content: string;
  orderedNumber?: number;
  checked?: boolean;
}

const HR_RE = /^(\s{0,3})([-*_])(?:\s*\2){2,}\s*$/;
const HEADING_RE = /^(\s{0,3})(#{1,3})\s+(.*)$/;
const TASK_RE = /^(\s{0,3})([-*+])\s+\[([ xX])\](?:\s+(.*))?$/;
const OL_RE = /^(\s{0,3})(\d+)\.\s+(.*)$/;
const UL_RE = /^(\s{0,3})([-*+])\s+(.*)$/;
const QUOTE_RE = /^(\s{0,3}>)(\s?)(.*)$/;

/** Descompone una línea Markdown en tipo, marcador inicial y contenido. */
export function parseMarkdownLine(raw: string): MarkdownLineInfo {
  const text = normalizedText(raw);
  let m = HR_RE.exec(text);
  if (m) return { kind: "hr", prefix: text, content: "" };
  m = HEADING_RE.exec(text);
  if (m) {
    const level = m[2].length;
    const content = m[3] ?? "";
    return {
      kind: level === 1 ? "h1" : level === 2 ? "h2" : "h3",
      prefix: text.slice(0, text.length - content.length),
      content,
    };
  }
  m = TASK_RE.exec(text);
  if (m) {
    const content = m[4] ?? "";
    return {
      kind: "task",
      prefix: text.slice(0, text.length - content.length),
      content,
      checked: m[3].toLowerCase() === "x",
    };
  }
  m = OL_RE.exec(text);
  if (m) {
    const content = m[3] ?? "";
    const num = parseInt(m[2], 10);
    return {
      kind: "ol",
      prefix: text.slice(0, text.length - content.length),
      content,
      orderedNumber: Number.isFinite(num) && num > 0 ? num : 1,
    };
  }
  m = UL_RE.exec(text);
  if (m) {
    const content = m[3] ?? "";
    return { kind: "ul", prefix: text.slice(0, text.length - content.length), content };
  }
  m = QUOTE_RE.exec(text);
  if (m) {
    const content = m[3] ?? "";
    return { kind: "quote", prefix: text.slice(0, text.length - content.length), content };
  }
  return { kind: "p", prefix: "", content: text };
}

/* ==========================================================================
   Render inline (marcadores atenuados o HTML limpio)
   ========================================================================== */

export interface InlineMarkdownOptions {
  /** Conserva los marcadores en `<span class="md-mark">` (editor en vivo). */
  markers?: boolean;
  /** Reconoce wikilinks y embeds `[[…]]` / `![[…]]`. */
  wikilinks?: boolean;
  /** Resalta etiquetas `#tag`. */
  tags?: boolean;
}

function markSpan(text: string, show: boolean): string {
  return show ? `<span class="md-mark">${escHtml(text)}</span>` : "";
}

function findClosingMarker(text: string, marker: string, from: number, end: number): number {
  const single = marker.length === 1;
  let idx = text.indexOf(marker, from);
  while (idx >= 0 && idx < end) {
    const prev = text[idx - 1];
    const next = text[idx + marker.length];
    const adjacent = single ? prev === marker || next === marker : false;
    const content = text.slice(from, idx);
    if (!adjacent && content.length > 0 && !/\s/.test(content[content.length - 1])) return idx;
    idx = text.indexOf(marker, idx + 1);
  }
  return -1;
}

function parseInlineRange(text: string, start: number, end: number, opts: InlineMarkdownOptions, depth: number): string {
  if (depth > 6) return escHtml(text.slice(start, end));
  const show = opts.markers !== false;
  const out: string[] = [];
  let i = start;
  while (i < end) {
    const ch = text[i];

    // Código en línea `código`
    if (ch === "`") {
      const close = text.indexOf("`", i + 1);
      if (close > i + 1 && close < end) {
        const content = text.slice(i + 1, close);
        out.push(markSpan("`", show), `<code class="md-code-inline">${escHtml(content)}</code>`, markSpan("`", show));
        i = close + 1;
        continue;
      }
    }

    // Wikilinks y embeds [[…]] / ![[…]]
    if (opts.wikilinks && (ch === "[" || (ch === "!" && text[i + 1] === "["))) {
      const slice = text.slice(i, end);
      const m = /^(!?)\[\[([^\[\]\n]+?)\]\]/.exec(slice);
      if (m) {
        const link = parseLinkInner(m[2], m[1] === "!");
        if (link) {
          const label = escHtml(show ? m[2] : linkDisplayText(link));
          const attrs = `data-md-link-type="${escAttr(link.type)}" data-md-link-key="${escAttr(link.key)}" data-md-link-raw="${escAttr(
            link.raw
          )}" data-md-link-embed="${link.embed ? "1" : "0"}"`;
          if (show) {
            const cls = link.embed ? "md-wikilink md-embed" : "md-wikilink";
            const title = link.embed ? link.raw : `${link.raw} · Ctrl+clic para abrir`;
            out.push(
              markSpan(m[1] ? "![[" : "[[", true),
              `<span class="${cls}" ${attrs} title="${escAttr(title)}">${label}</span>`,
              markSpan("]]", true)
            );
          } else {
            out.push(`<span class="md-wikilink${link.embed ? " md-embed" : ""}" ${attrs}>${label}</span>`);
          }
          i += m[0].length;
          continue;
        }
      }
    }

    // Enlaces Markdown [texto](https://…)
    if (ch === "[") {
      const m = /^\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/.exec(text.slice(i, end));
      if (m) {
        const labelHtml = parseInlineRange(m[1], 0, m[1].length, opts, depth + 1);
        if (show) {
          out.push(
            markSpan("[", true),
            `<span class="md-link-text" data-md-href="${escAttr(m[2])}" title="${escAttr(m[2])}">${labelHtml}</span>`,
            markSpan(`](${m[2]})`, true)
          );
        } else {
          out.push(
            `<a class="md-link" href="${escAttr(m[2])}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`
          );
        }
        i += m[0].length;
        continue;
      }
    }

    // HTML inline permitido: <u>…</u> y <mark>…</mark> (barra de formato)
    if (ch === "<") {
      const m = /^<(u|mark)>/i.exec(text.slice(i, end));
      if (m) {
        const tag = m[1].toLowerCase();
        const rest = text.slice(i + m[0].length, end);
        const closeRe = new RegExp(`</${tag}>`, "i");
        const cm = closeRe.exec(rest);
        if (cm) {
          const inner = rest.slice(0, cm.index);
          const innerHtml = parseInlineRange(inner, 0, inner.length, opts, depth + 1);
          out.push(markSpan(`<${tag}>`, show), `<${tag}>${innerHtml}</${tag}>`, markSpan(`</${tag}>`, show));
          i += m[0].length + cm.index + cm[0].length;
          continue;
        }
      }
    }

    // Énfasis: **negrita**, __negrita__, *cursiva*, _cursiva_, ~~tachado~~
    if (ch === "*" || ch === "_" || ch === "~") {
      const double = ch + ch;
      if (text.startsWith(double, i) && i + 2 < end) {
        const close = findClosingMarker(text, double, i + 2, end);
        if (close > i + 2) {
          const content = text.slice(i + 2, close);
          const boundaryOk =
            ch !== "_" || (!isWordChar(text[i - 1]) && !isWordChar(text[close + 2]));
          if (content && !/\s/.test(content[0]) && !/\s/.test(content[content.length - 1]) && boundaryOk) {
            const inner = parseInlineRange(content, 0, content.length, opts, depth + 1);
            const tag = ch === "~" ? "s" : "strong";
            out.push(markSpan(double, show), `<${tag}>${inner}</${tag}>`, markSpan(double, show));
            i = close + 2;
            continue;
          }
        }
      }
      if ((ch === "*" || ch === "_") && i + 1 < end && text[i + 1] !== ch && !/\s/.test(text[i + 1])) {
        const close = findClosingMarker(text, ch, i + 1, end);
        if (close > i + 1) {
          const content = text.slice(i + 1, close);
          const boundaryOk = ch !== "_" || (!isWordChar(text[i - 1]) && !isWordChar(text[close + 1]));
          if (!/\s/.test(content[content.length - 1]) && boundaryOk) {
            const inner = parseInlineRange(content, 0, content.length, opts, depth + 1);
            out.push(markSpan(ch, show), `<em>${inner}</em>`, markSpan(ch, show));
            i = close + 1;
            continue;
          }
        }
      }
    }

    // Etiquetas #tag
    if (opts.tags && ch === "#" && (i === start || /[\s(\[]/.test(text[i - 1]))) {
      const m = /^#([\p{L}\p{N}_/-]+)/u.exec(text.slice(i, end));
      if (m && !/^\d+$/.test(m[1])) {
        out.push(`<span class="md-tag-inline">#${escHtml(m[1])}</span>`);
        i += m[0].length;
        continue;
      }
    }

    // Texto plano hasta el siguiente carácter especial
    let next = i + 1;
    while (next < end && !"*_~`[<!#".includes(text[next])) next += 1;
    const plain = text.slice(i, next);
    out.push(show ? escHtml(plain) : escHtml(plain).replace(/\n/g, "<br>"));
    i = next;
  }
  return out.join("");
}

/** Renderiza Markdown inline a HTML seguro (marcadores opcionales en `.md-mark`). */
export function renderInlineMarkdown(text: string, opts: InlineMarkdownOptions = {}): string {
  const value = normalizedText(text);
  return parseInlineRange(value, 0, value.length, opts, 0);
}

export interface RenderedMarkdownLine {
  kind: MarkdownLineKind;
  html: string;
  num?: string;
  checked?: boolean;
}

/** Renderiza una línea Markdown para el editor en vivo (textContent === raw). */
export function renderMarkdownLineHtml(raw: string, opts: InlineMarkdownOptions = {}): RenderedMarkdownLine {
  const info = parseMarkdownLine(raw);
  const inlineOpts: InlineMarkdownOptions = { ...opts, markers: true };
  const mk = (text: string) => `<span class="md-mark">${escHtml(text)}</span>`;
  const body = renderInlineMarkdown(info.content, inlineOpts);
  const placeholder = body || "<br>";
  switch (info.kind) {
    case "hr":
      return { kind: "hr", html: `${mk(info.prefix)}<hr class="md-hr-el">` };
    case "task":
      return {
        kind: "task",
        html: `<span class="md-task-box" contenteditable="false" data-md-task="${info.checked ? "1" : "0"}" aria-hidden="true"></span>${mk(
          info.prefix
        )}${placeholder}`,
        checked: Boolean(info.checked),
      };
    case "ol":
      return {
        kind: "ol",
        html: `${mk(info.prefix)}${placeholder}`,
        num: `${info.orderedNumber ?? 1}.`,
      };
    case "ul":
      return { kind: "ul", html: `${mk(info.prefix)}${placeholder}` };
    case "h1":
    case "h2":
    case "h3":
    case "quote":
      return { kind: info.kind, html: `${mk(info.prefix)}${placeholder}` };
    default:
      return { kind: "p", html: body };
  }
}

/** HTML limpio (sin marcadores) a partir de líneas Markdown; para guardar y leer. */
export function markdownLinesToHtml(lines: string[]): string {
  const inlineOpts: InlineMarkdownOptions = { markers: false };
  const out: string[] = [];
  const list = Array.isArray(lines) ? lines.map((line) => normalizedText(String(line ?? ""))) : [];
  let i = 0;
  while (i < list.length) {
    const raw = list[i];
    if (!raw.trim()) {
      i += 1;
      continue;
    }
    const info = parseMarkdownLine(raw);
    if (info.kind === "ul" || info.kind === "ol" || info.kind === "task") {
      const kind = info.kind;
      const items: string[] = [];
      while (i < list.length) {
        const inf = parseMarkdownLine(list[i]);
        if (inf.kind !== kind) break;
        const content = renderInlineMarkdown(inf.content, inlineOpts);
        if (kind === "task") items.push(`<li data-checked="${inf.checked ? "true" : "false"}">${content}</li>`);
        else items.push(`<li>${content}</li>`);
        i += 1;
      }
      if (kind === "ol") out.push(`<ol>${items.join("")}</ol>`);
      else if (kind === "task") out.push(`<ul class="md-task-list">${items.join("")}</ul>`);
      else out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }
    if (info.kind === "quote") {
      const parts: string[] = [];
      while (i < list.length) {
        const inf = parseMarkdownLine(list[i]);
        if (inf.kind !== "quote") break;
        parts.push(renderInlineMarkdown(inf.content, inlineOpts));
        i += 1;
      }
      out.push(`<blockquote>${parts.join("<br>")}</blockquote>`);
      continue;
    }
    i += 1;
    if (info.kind === "hr") {
      out.push("<hr>");
      continue;
    }
    if (info.kind === "h1" || info.kind === "h2" || info.kind === "h3") {
      out.push(`<${info.kind}>${renderInlineMarkdown(info.content, inlineOpts)}</${info.kind}>`);
      continue;
    }
    out.push(`<p>${renderInlineMarkdown(info.content, inlineOpts)}</p>`);
  }
  return out.join("");
}

/* ==========================================================================
   HTML enriquecido → líneas Markdown (puro)
   ========================================================================== */

interface HtmlNode {
  tag?: string;
  attrs?: string;
  text?: string;
  children?: HtmlNode[];
}

function attrValue(attrs: string | undefined, name: string): string {
  if (!attrs) return "";
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(attrs);
  return m ? m[1] ?? m[2] ?? "" : "";
}

function parseHtmlFragment(html: string): HtmlNode[] {
  const root: HtmlNode = { tag: "#root", children: [] };
  const stack: HtmlNode[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    const parent = stack[stack.length - 1];
    if (m[4] !== undefined) {
      parent.children!.push({ text: decodeEntities(m[4]) });
      continue;
    }
    if (m[2] === undefined) continue;
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    const attrs = m[3] || "";
    if (closing) {
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].tag === tag) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    const node: HtmlNode = { tag, attrs, children: [] };
    parent.children!.push(node);
    if (tag === "br" || tag === "hr" || /\/\s*$/.test(attrs)) continue;
    stack.push(node);
  }
  return root.children || [];
}

function inlineNodesToMarkdown(nodes: HtmlNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.text !== undefined) {
      out += node.text;
      continue;
    }
    const tag = node.tag || "";
    if (tag === "script" || tag === "style" || tag === "template" || tag === "noscript") continue;
    if (tag === "br") {
      out += "\n";
      continue;
    }
    const inner = inlineNodesToMarkdown(node.children || []);
    if (tag === "strong" || tag === "b") out += `**${inner}**`;
    else if (tag === "em" || tag === "i") out += `*${inner}*`;
    else if (tag === "s" || tag === "strike" || tag === "del") out += `~~${inner}~~`;
    else if (tag === "code") out += `\`${inner}\``;
    else if (tag === "u") out += `<u>${inner}</u>`;
    else if (tag === "mark") out += `<mark>${inner}</mark>`;
    else if (tag === "a") {
      const href = attrValue(node.attrs, "href");
      if (href && /^(https?:|mailto:)/i.test(href)) out += `[${inner}](${href})`;
      else out += inner;
    } else out += inner;
  }
  return out;
}

function pushInlineRun(nodes: HtmlNode[], out: string[], prefix: string): void {
  if (!nodes.length) return;
  const md = inlineNodesToMarkdown(nodes);
  if (!md.trim()) return;
  const parts = md.split("\n");
  while (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  for (const part of parts) out.push(`${prefix}${part}`);
}

function blockNodesToLines(nodes: HtmlNode[], out: string[], prefix = ""): void {
  let run: HtmlNode[] = [];
  const flush = () => {
    if (run.length) {
      pushInlineRun(run, out, prefix);
      run = [];
    }
  };
  for (const node of nodes) {
    if (node.text !== undefined || !node.tag) {
      run.push(node);
      continue;
    }
    const tag = node.tag;
    if (tag === "script" || tag === "style" || tag === "template" || tag === "noscript") continue;
    if (tag === "br") {
      run.push(node);
      continue;
    }
    const children = node.children || [];
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      flush();
      const hashes = tag === "h1" ? "#" : tag === "h2" ? "##" : "###";
      const md = inlineNodesToMarkdown(children).replace(/\n+$/g, "");
      for (const part of md.split("\n")) out.push(`${prefix}${hashes} ${part}`);
      continue;
    }
    if (tag === "p" || tag === "div") {
      flush();
      const md = inlineNodesToMarkdown(children);
      if (!md.trim()) {
        out.push(`${prefix}`);
        continue;
      }
      const parts = md.split("\n");
      while (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
      for (const part of parts) out.push(`${prefix}${part}`);
      continue;
    }
    if (tag === "blockquote") {
      flush();
      const inner: string[] = [];
      blockNodesToLines(children, inner, "");
      if (!inner.length) out.push(`${prefix}>`);
      else for (const line of inner) out.push(line ? `${prefix}> ${line}` : `${prefix}>`);
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      flush();
      const taskList = /\bclass\s*=\s*["'][^"']*\bmd-task-list\b/i.test(node.attrs || "");
      let index = 1;
      for (const child of children) {
        if (child.tag !== "li") continue;
        const liChildren = child.children || [];
        const md = inlineNodesToMarkdown(liChildren);
        const checkedAttr = attrValue(child.attrs, "data-checked");
        const isTask = taskList || checkedAttr === "true" || checkedAttr === "false";
        let marker: string;
        if (isTask) marker = checkedAttr === "true" ? "- [x] " : "- [ ] ";
        else if (tag === "ol") marker = `${index}. `;
        else marker = "- ";
        const parts = md.split("\n");
        while (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
        out.push(`${prefix}${marker}${parts[0] ?? ""}`);
        for (let k = 1; k < parts.length; k += 1) out.push(`${prefix}${parts[k]}`);
        index += 1;
      }
      continue;
    }
    if (tag === "hr") {
      flush();
      out.push(`${prefix}---`);
      continue;
    }
    // Etiquetas inline sueltas a nivel de bloque: se acumulan como texto.
    run.push(node);
  }
  flush();
}

/** Convierte HTML enriquecido saneado en líneas Markdown editables. */
export function richHtmlToMarkdownLines(html: string): string[] {
  const input = String(html ?? "");
  if (!input.trim()) return [""];
  const nodes = parseHtmlFragment(input);
  const out: string[] = [];
  blockNodesToLines(nodes, out);
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.length ? out : [""];
}

/** Convierte texto Markdown (una o varias líneas) a HTML limpio (utilidad/pruebas). */
export function markdownTextToHtml(text: string): string {
  return markdownLinesToHtml(String(text ?? "").replace(/\r\n?/g, "\n").split("\n"));
}

/* ==========================================================================
   Comandos de formato sobre la línea fuente (puro)
   ========================================================================== */

export type MarkdownCommand = "bold" | "italic" | "underline" | "strikeThrough" | "removeFormat";

interface MarkerPair {
  open: string;
  close: string;
}

const COMMAND_MARKERS: Record<Exclude<MarkdownCommand, "removeFormat">, MarkerPair> = {
  bold: { open: "**", close: "**" },
  italic: { open: "*", close: "*" },
  underline: { open: "<u>", close: "</u>" },
  strikeThrough: { open: "~~", close: "~~" },
};

function stripInlineFormatting(text: string): string {
  let s = text;
  let prev = "";
  while (prev !== s) {
    prev = s;
    s = s
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/<u>([\s\S]*?)<\/u>/gi, "$1")
      .replace(/<mark>([\s\S]*?)<\/mark>/gi, "$1")
      .replace(/\*([^*\s][^*]*?)\*/g, "$1")
      .replace(/(^|[^\w_])_([^_\s][^_]*?)_(?=[^\w_]|$)/g, "$1$2");
  }
  return s;
}

/** Aplica un comando de formato sobre la selección de una línea Markdown. */
export function applyMarkdownCommand(
  line: string,
  start: number,
  end: number,
  cmd: MarkdownCommand | string
): { line: string; start: number; end: number } {
  const text = String(line ?? "");
  let s = Math.max(0, Math.min(start, text.length));
  let e = Math.max(s, Math.min(end, text.length));

  if (cmd === "removeFormat") {
    if (s === e) return { line: text, start: s, end: e };
    // Si la selección está dentro de un formato envolvente, quita también los marcadores externos.
    for (const pair of Object.values(COMMAND_MARKERS)) {
      const before = text.slice(Math.max(0, s - pair.open.length), s);
      const after = text.slice(e, e + pair.close.length);
      if (before === pair.open && after === pair.close) {
        const removedOpen = pair.open.length;
        const newLine = text.slice(0, s - removedOpen) + text.slice(s, e) + text.slice(e + pair.close.length);
        const newStart = s - removedOpen;
        const newEnd = newStart + (e - s);
        return { line: newLine, start: newStart, end: newEnd };
      }
    }
    const selected = text.slice(s, e);
    const cleaned = stripInlineFormatting(selected);
    const newLine = text.slice(0, s) + cleaned + text.slice(e);
    return { line: newLine, start: s, end: s + cleaned.length };
  }

  const pair = COMMAND_MARKERS[cmd as Exclude<MarkdownCommand, "removeFormat">];
  if (!pair) return { line: text, start: s, end: e };
  const { open, close } = pair;
  const single = open.length === 1;

  if (s === e) {
    // Sin selección: intenta envolver la palabra bajo el cursor.
    let left = s;
    let right = e;
    while (left > 0 && /[\p{L}\p{N}]/u.test(text[left - 1])) left -= 1;
    while (right < text.length && /[\p{L}\p{N}]/u.test(text[right])) right += 1;
    if (left < right) {
      s = left;
      e = right;
    } else {
      const newLine = text.slice(0, s) + open + close + text.slice(s);
      const caret = s + open.length;
      return { line: newLine, start: caret, end: caret };
    }
  }

  const beforeOpen = text.slice(Math.max(0, s - open.length), s);
  const afterClose = text.slice(e, e + close.length);
  const openBlocked = single && text[s - open.length - 1] === open;
  const closeBlocked = single && text[e + close.length] === close;
  if (beforeOpen === open && afterClose === close && !openBlocked && !closeBlocked) {
    const newLine = text.slice(0, s - open.length) + text.slice(s, e) + text.slice(e + close.length);
    const newStart = s - open.length;
    return { line: newLine, start: newStart, end: newStart + (e - s) };
  }

  const selected = text.slice(s, e);
  if (
    selected.length >= open.length + close.length &&
    selected.startsWith(open) &&
    selected.endsWith(close)
  ) {
    const inner = selected.slice(open.length, selected.length - close.length);
    const newLine = text.slice(0, s) + inner + text.slice(e);
    return { line: newLine, start: s, end: s + inner.length };
  }

  const newLine = text.slice(0, s) + open + text.slice(s, e) + close + text.slice(e);
  return { line: newLine, start: s + open.length, end: e + open.length };
}

/** Divide una línea al pulsar Enter respetando listas, checklists y citas. */
export function splitMarkdownLineOnEnter(
  raw: string,
  offset: number
): { current: string; next: string; caretLine: "current" | "next"; caret: number; exit?: boolean } {
  const text = normalizedText(raw);
  const pos = Math.max(0, Math.min(offset, text.length));
  const info = parseMarkdownLine(text);
  const before = text.slice(0, pos);
  const after = text.slice(pos);
  const isListLike = info.kind === "ul" || info.kind === "ol" || info.kind === "task" || info.kind === "quote";
  if (!isListLike) {
    return { current: before, next: after, caretLine: "next", caret: 0 };
  }
  const prefix = info.prefix;
  if (!info.content.trim() && pos >= prefix.length) {
    return { current: "", next: "", caretLine: "current", caret: 0, exit: true };
  }
  if (pos >= prefix.length) {
    let nextPrefix = prefix;
    if (info.kind === "ol") {
      const nextNum = (info.orderedNumber ?? 1) + 1;
      nextPrefix = prefix.replace(/\d+\./, `${nextNum}.`);
    } else if (info.kind === "task") {
      nextPrefix = prefix.replace(/\[[ xX]\]/, "[ ]");
    }
    return {
      current: text.slice(0, pos),
      next: nextPrefix + after,
      caretLine: "next",
      caret: nextPrefix.length,
    };
  }
  return { current: before, next: after, caretLine: "next", caret: 0 };
}

/* ==========================================================================
   Editor Markdown en vivo sobre contenteditable (por líneas)
   ========================================================================== */

export interface LiveMarkdownEditorOptions {
  value: string;
  placeholder?: string;
  spellcheck?: boolean;
  wikilinks?: boolean;
  tags?: boolean;
  ariaLabel?: string;
  onChange?: (value: string) => void;
  /** Avisa antes de mutar el modelo; `structural` indica Enter, pegar, borrar selección, etc. */
  onBeforeChange?: (structural?: boolean) => void;
  onLinkClick?: (link: ParsedLink) => void;
  onSelectionChange?: () => void;
  onKeyDown?: (e: KeyboardEvent) => boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

export interface LiveMarkdownEditor {
  readonly element: HTMLElement;
  getValue(): string;
  setValue(md: string, opts?: { silent?: boolean }): void;
  focus(opts?: { line?: number; offset?: number | "end" }): void;
  blur(): void;
  getActiveLineContext(): { index: number; line: string; offset: number } | null;
  getSelectionInfo(): { index: number; start: number; end: number; line: string } | null;
  setSelection(index: number, start: number, end?: number): void;
  replaceActiveLine(line: string, caret: number): void;
  applyCommand(cmd: MarkdownCommand | string): void;
  getFormatState(): Record<string, boolean>;
  getCaretRect(): DOMRect | null;
  sync(): void;
  destroy(): void;
}

interface UndoSnapshot {
  value: string;
  index: number;
  offset: number;
}

interface SelectionInfo {
  startLine: HTMLElement;
  startIndex: number;
  startOffset: number;
  endLine: HTMLElement;
  endIndex: number;
  endOffset: number;
  collapsed: boolean;
}

export function createLiveMarkdownEditor(root: HTMLElement, options: LiveMarkdownEditorOptions): LiveMarkdownEditor {
  const lineOpts: InlineMarkdownOptions = { markers: true, wikilinks: options.wikilinks, tags: options.tags };
  let lines: string[] = normalizedText(options.value ?? "").replace(/\r\n?/g, "\n").split("\n");
  if (!lines.length) lines = [""];
  let destroyed = false;
  let composing = false;
  let lastCaret: { index: number; offset: number } = { index: 0, offset: 0 };
  let lastSelectionSig = "";
  let undoStack: UndoSnapshot[] = [];
  let redoStack: UndoSnapshot[] = [];
  let lastUndoKey = "";
  let lastUndoAt = 0;

  root.classList.add("md-live");
  root.setAttribute("contenteditable", "true");
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-multiline", "true");
  if (options.ariaLabel) root.setAttribute("aria-label", options.ariaLabel);
  if (options.placeholder) root.dataset.placeholder = options.placeholder;
  root.setAttribute("spellcheck", options.spellcheck === false ? "false" : "true");

  const lineEls = (): HTMLElement[] =>
    Array.from(root.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains("md-line"));

  const lineFromNode = (node: Node | null): HTMLElement | null => {
    let current: Node | null = node;
    while (current && current !== root) {
      if (current instanceof HTMLElement && current.classList.contains("md-line")) return current;
      current = current.parentNode;
    }
    return null;
  };

  const lineIndexOf = (line: HTMLElement): number => Array.prototype.indexOf.call(root.children, line);

  const lineOuterHtml = (raw: string): string => {
    const res = renderMarkdownLineHtml(raw, lineOpts);
    const attrs = [`class="md-line md-line-${res.kind}"`, `data-kind="${res.kind}"`];
    if (res.num) attrs.push(`data-num="${escAttr(res.num)}"`);
    if (res.checked !== undefined) attrs.push(`data-checked="${res.checked ? "true" : "false"}"`);
    return `<div ${attrs.join(" ")}>${res.html}</div>`;
  };

  const renderLineEl = (el: HTMLElement, raw: string, keepActive = true): void => {
    const wasActive = keepActive && el.classList.contains("is-active");
    const res = renderMarkdownLineHtml(raw, lineOpts);
    el.className = `md-line md-line-${res.kind}${wasActive ? " is-active" : ""}`;
    el.dataset.kind = res.kind;
    if (res.num) el.dataset.num = res.num;
    else delete el.dataset.num;
    if (res.checked !== undefined) el.dataset.checked = res.checked ? "true" : "false";
    else delete el.dataset.checked;
    el.innerHTML = res.html;
  };

  const rawTextFromLine = (line: HTMLElement): string => {
    let out = "";
    const walk = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        out += (node as Text).data;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      if (el.tagName === "BR") {
        out += "\n";
        return;
      }
      if (el.classList.contains("md-task-box")) return;
      for (const child of Array.from(el.childNodes)) walk(child);
    };
    for (const child of Array.from(line.childNodes)) walk(child);
    return normalizedText(out).replace(/\n$/, "");
  };

  const offsetInLine = (line: HTMLElement, container: Node, offset: number): number => {
    const range = document.createRange();
    try {
      range.selectNodeContents(line);
      range.setEnd(container, offset);
    } catch {
      return 0;
    }
    return range.toString().length;
  };

  const selectionInfo = (): SelectionInfo | null => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer)) return null;
    const startLine = lineFromNode(range.startContainer);
    if (!startLine) return null;
    const startIndex = lineIndexOf(startLine);
    if (startIndex < 0) return null;
    const startOffset = offsetInLine(startLine, range.startContainer, range.startOffset);
    let endLine = startLine;
    let endIndex = startIndex;
    let endOffset = startOffset;
    if (root.contains(range.endContainer)) {
      const candidate = lineFromNode(range.endContainer);
      if (candidate) {
        endLine = candidate;
        endIndex = lineIndexOf(candidate);
        endOffset = offsetInLine(candidate, range.endContainer, range.endOffset);
      }
    }
    if (endIndex < startIndex || (endIndex === startIndex && endOffset < startOffset)) {
      return {
        startLine: endLine,
        startIndex: endIndex,
        startOffset: endOffset,
        endLine: startLine,
        endIndex: startIndex,
        endOffset: startOffset,
        collapsed: endIndex === startIndex && endOffset === startOffset,
      };
    }
    return {
      startLine,
      startIndex,
      startOffset,
      endLine,
      endIndex,
      endOffset,
      collapsed: startIndex === endIndex && startOffset === endOffset,
    };
  };

  const pointInLine = (line: HTMLElement, offset: number): { node: Node; offset: number } => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let remaining = Math.max(0, offset);
    let last: Text | null = null;
    let node = walker.nextNode() as Text | null;
    while (node) {
      const len = node.data.length;
      if (remaining <= len) return { node, offset: remaining };
      remaining -= len;
      last = node;
      node = walker.nextNode() as Text | null;
    }
    if (last) return { node: last, offset: last.data.length };
    return { node: line, offset: 0 };
  };

  const markActiveLine = (line: HTMLElement | null): void => {
    for (const el of lineEls()) el.classList.toggle("is-active", el === line);
  };

  const placeCaret = (index: number, startOffset: number, endOffset?: number): void => {
    const lineList = lineEls();
    if (!lineList.length) return;
    const idx = Math.max(0, Math.min(index, lineList.length - 1));
    const line = lineList[idx];
    markActiveLine(line);
    const start = Math.max(0, Math.min(startOffset, lines[idx].length));
    const end = endOffset === undefined ? start : Math.max(start, Math.min(endOffset, lines[idx].length));
    const a = pointInLine(line, start);
    const b = end > start ? pointInLine(line, end) : a;
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    try {
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
    } catch {
      range.selectNodeContents(line);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
    lastCaret = { index: idx, offset: end };
  };

  const updateEmptyClass = (): void => {
    root.classList.toggle("is-empty", lines.length === 1 && lines[0] === "");
  };

  const renderAll = (): void => {
    root.innerHTML = lines.map((raw) => lineOuterHtml(raw)).join("");
    updateEmptyClass();
  };

  const getValue = (): string => lines.join("\n");

  const emitChange = (): void => {
    updateEmptyClass();
    options.onChange?.(getValue());
  };

  const pushUndo = (key: string | null): void => {
    const now = Date.now();
    if (key && lastUndoKey === key && now - lastUndoAt < 700) {
      lastUndoAt = now;
      return;
    }
    undoStack.push({ value: getValue(), index: lastCaret.index, offset: lastCaret.offset });
    if (undoStack.length > 150) undoStack.shift();
    redoStack = [];
    lastUndoKey = key || "";
    lastUndoAt = now;
  };

  const applySnapshot = (snap: UndoSnapshot): void => {
    lines = normalizedText(snap.value).split("\n");
    if (!lines.length) lines = [""];
    renderAll();
    placeCaret(Math.min(snap.index, lines.length - 1), snap.offset);
    emitChange();
  };

  const doUndo = (): void => {
    if (options.onUndo) {
      options.onUndo();
      return;
    }
    const snap = undoStack.pop();
    if (!snap) return;
    redoStack.push({ value: getValue(), index: lastCaret.index, offset: lastCaret.offset });
    lastUndoKey = "";
    applySnapshot(snap);
  };

  const doRedo = (): void => {
    if (options.onRedo) {
      options.onRedo();
      return;
    }
    const snap = redoStack.pop();
    if (!snap) return;
    undoStack.push({ value: getValue(), index: lastCaret.index, offset: lastCaret.offset });
    lastUndoKey = "";
    applySnapshot(snap);
  };

  const reRenderLineAt = (index: number): void => {
    const el = root.children[index];
    if (el instanceof HTMLElement) renderLineEl(el, lines[index] ?? "");
  };

  const handleInput = (): void => {
    if (destroyed) return;
    if (composing) return;
    const info = selectionInfo();
    if (!info) return;
    const idx = info.startIndex;
    const line = info.startLine;
    const raw = rawTextFromLine(line);
    const caret = info.startOffset;
    if (raw === lines[idx]) {
      if (!line.classList.contains("is-active")) markActiveLine(line);
      return;
    }
    pushUndo("type");
    options.onBeforeChange?.(false);
    lines[idx] = raw;
    reRenderLineAt(idx);
    placeCaret(idx, Math.min(caret, raw.length));
    emitChange();
  };

  const deleteSelection = (): boolean => {
    const info = selectionInfo();
    if (!info || info.collapsed) return false;
    pushUndo(null);
    options.onBeforeChange?.(true);
    if (info.startIndex === info.endIndex) {
      const raw = lines[info.startIndex];
      lines[info.startIndex] = raw.slice(0, info.startOffset) + raw.slice(info.endOffset);
      reRenderLineAt(info.startIndex);
      placeCaret(info.startIndex, info.startOffset);
    } else {
      const merged =
        lines[info.startIndex].slice(0, info.startOffset) + lines[info.endIndex].slice(info.endOffset);
      lines.splice(info.startIndex, info.endIndex - info.startIndex + 1, merged);
      renderAll();
      placeCaret(info.startIndex, info.startOffset);
    }
    emitChange();
    return true;
  };

  const handleEnter = (shift: boolean): void => {
    if (destroyed) return;
    let info = selectionInfo();
    if (!info) return;
    if (!info.collapsed) {
      deleteSelection();
      info = selectionInfo();
      if (!info) return;
    }
    const idx = info.startIndex;
    const raw = lines[idx];
    const offset = info.startOffset;
    if (shift) {
      pushUndo(null);
      options.onBeforeChange?.(true);
      lines[idx] = raw.slice(0, offset) + "\n" + raw.slice(offset);
      reRenderLineAt(idx);
      placeCaret(idx, offset + 1);
      emitChange();
      return;
    }
    const split = splitMarkdownLineOnEnter(raw, offset);
    if (split.exit) {
      pushUndo(null);
      options.onBeforeChange?.(true);
      lines[idx] = "";
      reRenderLineAt(idx);
      placeCaret(idx, 0);
      emitChange();
      return;
    }
    pushUndo(null);
    options.onBeforeChange?.(true);
    lines.splice(idx, 1, split.current, split.next);
    renderAll();
    const targetIndex = split.caretLine === "next" ? idx + 1 : idx;
    placeCaret(targetIndex, split.caret);
    emitChange();
  };

  const insertTextAtSelection = (text: string): void => {
    const info = selectionInfo();
    if (!info) return;
    const clean = normalizedText(text).replace(/\r\n?/g, "\n");
    if (!clean) return;
    pushUndo("type");
    options.onBeforeChange?.(false);
    const idx = info.startIndex;
    if (info.startIndex !== info.endIndex) {
      const merged = lines[info.startIndex].slice(0, info.startOffset) + lines[info.endIndex].slice(info.endOffset);
      lines.splice(info.startIndex, info.endIndex - info.startIndex + 1, merged);
    } else {
      lines[idx] = lines[idx].slice(0, info.startOffset) + lines[idx].slice(info.endOffset);
    }
    const base = lines[idx];
    const at = info.startOffset;
    if (!clean.includes("\n")) {
      lines[idx] = base.slice(0, at) + clean + base.slice(at);
      reRenderLineAt(idx);
      placeCaret(idx, at + clean.length);
    } else {
      const parts = clean.split("\n");
      const first = base.slice(0, at) + parts[0];
      const lastPart = parts[parts.length - 1];
      const last = lastPart + base.slice(at);
      lines.splice(idx, 1, first, ...parts.slice(1, -1), last);
      renderAll();
      placeCaret(idx + parts.length - 1, lastPart.length);
    }
    emitChange();
  };

  const mergeWithPrevious = (index: number): void => {
    if (index <= 0 || index >= lines.length) return;
    pushUndo(null);
    options.onBeforeChange?.(true);
    const prevRaw = lines[index - 1];
    lines.splice(index - 1, 2, prevRaw + lines[index]);
    renderAll();
    placeCaret(index - 1, prevRaw.length);
    emitChange();
  };

  const mergeWithNext = (index: number): void => {
    if (index < 0 || index >= lines.length - 1) return;
    pushUndo(null);
    options.onBeforeChange?.(true);
    const raw = lines[index];
    lines.splice(index, 2, raw + lines[index + 1]);
    renderAll();
    placeCaret(index, raw.length);
    emitChange();
  };

  const stripPrefix = (index: number): void => {
    const info = parseMarkdownLine(lines[index]);
    if (!info.prefix.length) return;
    pushUndo(null);
    options.onBeforeChange?.(true);
    lines[index] = info.content;
    reRenderLineAt(index);
    placeCaret(index, 0);
    emitChange();
  };

  const deleteWordRange = (info: SelectionInfo, backward: boolean): { start: number; end: number } => {
    const raw = lines[info.startIndex];
    let s = info.startOffset;
    let e = info.startOffset;
    if (backward) {
      while (s > 0 && /\s/.test(raw[s - 1])) s -= 1;
      while (s > 0 && !/\s/.test(raw[s - 1])) s -= 1;
    } else {
      while (e < raw.length && /\s/.test(raw[e])) e += 1;
      while (e < raw.length && !/\s/.test(raw[e])) e += 1;
    }
    for (const marker of ["**", "__", "~~", "*", "_", "`"]) {
      if (raw.slice(Math.max(0, s - marker.length), s) === marker && raw.slice(e, e + marker.length) === marker) {
        if (marker === "*" && (raw[s - 2] === "*" || raw[e + 1] === "*")) continue;
        s -= marker.length;
        e += marker.length;
        break;
      }
    }
    return { start: s, end: e };
  };

  const handlePaste = (e: ClipboardEvent): void => {
    e.preventDefault();
    const text = normalizedText(e.clipboardData?.getData("text/plain") || "").replace(/\r\n?/g, "\n");
    if (!text) return;
    let info = selectionInfo();
    if (!info) return;
    pushUndo(null);
    options.onBeforeChange?.(true);
    let idx = info.startIndex;
    let raw = lines[idx];
    let start = info.startOffset;
    const end = info.endOffset;
    if (info.startIndex !== info.endIndex) {
      const merged = lines[info.startIndex].slice(0, start) + lines[info.endIndex].slice(end);
      lines.splice(info.startIndex, info.endIndex - info.startIndex + 1, merged);
      raw = merged;
      start = info.startOffset;
    } else {
      lines[idx] = raw.slice(0, start) + raw.slice(end);
      raw = lines[idx];
    }
    const parts = text.split("\n");
    if (parts.length === 1) {
      lines[idx] = raw.slice(0, start) + parts[0] + raw.slice(start);
      renderAll();
      placeCaret(idx, start + parts[0].length);
      emitChange();
      return;
    }
    const first = raw.slice(0, start) + parts[0];
    const lastPart = parts[parts.length - 1];
    const last = lastPart + raw.slice(start);
    const middle = parts.slice(1, -1);
    lines.splice(idx, 1, first, ...middle, last);
    renderAll();
    placeCaret(idx + parts.length - 1, lastPart.length);
    emitChange();
    info = selectionInfo();
  };

  const syncActiveFromSelection = (): void => {
    if (destroyed || !root.isConnected) return;
    const sel = window.getSelection();
    let line: HTMLElement | null = null;
    if (sel && sel.rangeCount > 0 && root.contains(sel.anchorNode)) line = lineFromNode(sel.anchorNode);
    if (!line) {
      if (root.contains(document.activeElement)) return;
      markActiveLine(null);
      return;
    }
    markActiveLine(line);
    const info = selectionInfo();
    if (!info) return;
    lastCaret = { index: info.startIndex, offset: info.endOffset };
    const sig = `${info.startIndex}:${info.startOffset}:${info.endIndex}:${info.endOffset}`;
    if (sig !== lastSelectionSig) {
      lastSelectionSig = sig;
      options.onSelectionChange?.();
    }
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (destroyed) return;
    if (options.onKeyDown?.(e)) return;
    if (composing || e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      doRedo();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      handleEnter(e.shiftKey);
      return;
    }
    if (e.key === "Backspace") {
      const info = selectionInfo();
      if (!info) return;
      if (!info.collapsed) {
        e.preventDefault();
        deleteSelection();
        return;
      }
      if (info.startOffset === 0) {
        e.preventDefault();
        if (info.startIndex === 0) return;
        mergeWithPrevious(info.startIndex);
        return;
      }
      const lineInfo = parseMarkdownLine(lines[info.startIndex]);
      if (lineInfo.prefix.length > 0 && info.startOffset === lineInfo.prefix.length) {
        e.preventDefault();
        stripPrefix(info.startIndex);
      }
      return;
    }
    if (e.key === "Delete") {
      const info = selectionInfo();
      if (!info) return;
      if (!info.collapsed) {
        e.preventDefault();
        deleteSelection();
        return;
      }
      const raw = lines[info.startIndex];
      if (info.startOffset >= raw.length && info.startIndex < lines.length - 1) {
        e.preventDefault();
        mergeWithNext(info.startIndex);
      }
      return;
    }
    if (e.key === "ArrowLeft" && !e.shiftKey) {
      const info = selectionInfo();
      if (info && info.collapsed && info.startOffset === 0 && info.startIndex > 0) {
        e.preventDefault();
        placeCaret(info.startIndex - 1, lines[info.startIndex - 1].length);
        syncActiveFromSelection();
      }
      return;
    }
    if (e.key === "ArrowRight" && !e.shiftKey) {
      const info = selectionInfo();
      if (
        info &&
        info.collapsed &&
        info.startOffset === lines[info.startIndex].length &&
        info.startIndex < lines.length - 1
      ) {
        e.preventDefault();
        placeCaret(info.startIndex + 1, 0);
        syncActiveFromSelection();
      }
    }
  };

  const onBeforeInput = (e: InputEvent): void => {
    if (destroyed || composing) return;
    if (e.inputType === "insertParagraph") {
      e.preventDefault();
      handleEnter(false);
      return;
    }
    if (e.inputType === "insertLineBreak") {
      e.preventDefault();
      handleEnter(true);
      return;
    }
    if (e.inputType === "historyUndo") {
      e.preventDefault();
      doUndo();
      return;
    }
    if (e.inputType === "historyRedo") {
      e.preventDefault();
      doRedo();
      return;
    }
    if (e.inputType === "insertText" && typeof e.data === "string") {
      e.preventDefault();
      insertTextAtSelection(e.data);
      return;
    }
    if (e.inputType === "deleteContentBackward" || e.inputType === "deleteContentForward") {
      const info = selectionInfo();
      if (!info) return;
      if (!info.collapsed) {
        e.preventDefault();
        deleteSelection();
        return;
      }
      if (e.inputType === "deleteContentBackward") {
        if (info.startOffset === 0 && info.startIndex > 0) {
          e.preventDefault();
          mergeWithPrevious(info.startIndex);
          return;
        }
        const li = parseMarkdownLine(lines[info.startIndex]);
        if (li.prefix.length > 0 && info.startOffset === li.prefix.length) {
          e.preventDefault();
          stripPrefix(info.startIndex);
        }
      } else {
        const raw = lines[info.startIndex];
        if (info.startOffset >= raw.length && info.startIndex < lines.length - 1) {
          e.preventDefault();
          mergeWithNext(info.startIndex);
        }
      }
      return;
    }
    if (e.inputType === "deleteWordBackward" || e.inputType === "deleteWordForward") {
      const info = selectionInfo();
      if (!info) return;
      e.preventDefault();
      if (!info.collapsed) {
        deleteSelection();
        return;
      }
      const range = deleteWordRange(info, e.inputType === "deleteWordBackward");
      if (range.start === range.end) return;
      pushUndo(null);
      options.onBeforeChange?.(true);
      const raw = lines[info.startIndex];
      lines[info.startIndex] = raw.slice(0, range.start) + raw.slice(range.end);
      reRenderLineAt(info.startIndex);
      placeCaret(info.startIndex, range.start);
      emitChange();
    }
  };

  const onCompositionStart = (): void => {
    composing = true;
  };

  const onCompositionEnd = (): void => {
    composing = false;
    handleInput();
  };

  const onMousedown = (e: MouseEvent): void => {
    const target = e.target as Element | null;
    const box = target?.closest<HTMLElement>(".md-task-box");
    if (!box) return;
    const line = lineFromNode(box);
    if (!line) return;
    const idx = lineIndexOf(line);
    if (idx < 0) return;
    const info = parseMarkdownLine(lines[idx]);
    if (info.kind !== "task") return;
    e.preventDefault();
    pushUndo(null);
    options.onBeforeChange?.(true);
    const checked = !info.checked;
    const newPrefix = info.prefix.replace(/\[[ xX]\]/, checked ? "[x]" : "[ ]");
    lines[idx] = newPrefix + info.content;
    renderLineEl(line, lines[idx], false);
    emitChange();
  };

  const onClick = (e: MouseEvent): void => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const target = e.target as Element | null;
    const linkEl = target?.closest<HTMLElement>("[data-md-link-raw]");
    if (!linkEl) return;
    const raw = linkEl.getAttribute("data-md-link-raw") || "";
    const m = /^!?\[\[([\s\S]+)\]\]$/.exec(raw);
    if (!m) return;
    const link = parseLinkInner(m[1], raw.startsWith("!"));
    if (link) {
      e.preventDefault();
      options.onLinkClick?.(link);
    }
  };

  const onFocus = (): void => {
    if (destroyed) return;
    const sel = window.getSelection();
    const inside = sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).startContainer);
    if (!inside) {
      const last = lineEls().length - 1;
      if (last >= 0) placeCaret(last, lines[last].length);
    } else {
      syncActiveFromSelection();
    }
    options.onFocus?.();
  };

  const onBlur = (): void => {
    if (destroyed) return;
    window.setTimeout(() => {
      if (destroyed) return;
      if (root.contains(document.activeElement)) return;
      markActiveLine(null);
      options.onBlur?.();
    }, 0);
  };

  const onSelectionChange = (): void => {
    syncActiveFromSelection();
  };

  const onPaste = (e: ClipboardEvent): void => {
    handlePaste(e);
  };

  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("beforeinput", onBeforeInput);
  root.addEventListener("input", handleInput);
  root.addEventListener("compositionstart", onCompositionStart);
  root.addEventListener("compositionend", onCompositionEnd);
  root.addEventListener("mousedown", onMousedown);
  root.addEventListener("click", onClick);
  root.addEventListener("focus", onFocus);
  root.addEventListener("blur", onBlur);
  root.addEventListener("paste", onPaste);
  document.addEventListener("selectionchange", onSelectionChange);

  renderAll();

  const focus = (opts: { line?: number; offset?: number | "end" } = {}): void => {
    if (destroyed) return;
    try {
      root.focus({ preventScroll: true });
    } catch {
      root.focus();
    }
    const sel = window.getSelection();
    const inside = sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).startContainer);
    if (opts.line === undefined && opts.offset === undefined && inside) {
      syncActiveFromSelection();
      return;
    }
    const idx = opts.line !== undefined ? Math.max(0, Math.min(opts.line, lines.length - 1)) : lines.length - 1;
    const offset = opts.offset === undefined || opts.offset === "end" ? lines[idx].length : opts.offset;
    placeCaret(idx, offset);
    lastSelectionSig = "";
  };

  const getSelectionInfo = (): { index: number; start: number; end: number; line: string } | null => {
    const info = selectionInfo();
    if (!info) return null;
    const start = info.startOffset;
    const end = info.startIndex === info.endIndex ? info.endOffset : lines[info.startIndex].length;
    return { index: info.startIndex, start, end, line: lines[info.startIndex] };
  };

  const getActiveLineContext = (): { index: number; line: string; offset: number } | null => {
    const info = selectionInfo();
    if (!info) return null;
    return {
      index: info.startIndex,
      line: lines[info.startIndex],
      offset: info.collapsed ? info.startOffset : info.endOffset,
    };
  };

  const getFormatState = (): Record<string, boolean> => {
    const info = selectionInfo();
    const state: Record<string, boolean> = {};
    if (!info) return state;
    const line = lines[info.startIndex];
    const start = info.startOffset;
    const end = info.startIndex === info.endIndex ? info.endOffset : line.length;
    const check = (open: string, close: string): boolean => {
      const before = line.slice(Math.max(0, start - open.length), start);
      const after = line.slice(end, end + close.length);
      if (before === open && after === close) {
        if (open === "*" && (line[start - 2] === "*" || line[end + 1] === "*")) return false;
        return true;
      }
      const selected = line.slice(start, end);
      if (selected.startsWith(open) && selected.endsWith(close) && selected.length >= open.length + close.length) {
        if (open === "*" && (selected.startsWith("**") || selected.endsWith("**"))) return false;
        return true;
      }
      if (start === end) {
        const beforeAll = line.slice(0, start);
        const afterAll = line.slice(start);
        const openIdx = beforeAll.lastIndexOf(open);
        const closeIdx = afterAll.indexOf(close);
        if (openIdx >= 0 && closeIdx >= 0) {
          if (open === "*") {
            const beforeOpen = beforeAll[openIdx - 1];
            const afterOpen = beforeAll[openIdx + 1];
            if (beforeOpen === "*" || afterOpen === "*") return false;
          }
          return true;
        }
      }
      return false;
    };
    state.bold = check("**", "**");
    state.italic = check("*", "*");
    state.underline = check("<u>", "</u>");
    state.strikeThrough = check("~~", "~~");
    return state;
  };

  const sync = (): void => {
    if (destroyed) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer)) return;
    const line = lineFromNode(range.startContainer);
    if (!line) return;
    const idx = lineIndexOf(line);
    if (idx < 0) return;
    const raw = rawTextFromLine(line);
    if (raw === lines[idx]) return;
    pushUndo("type");
    lines[idx] = raw;
    const offset = offsetInLine(line, range.startContainer, range.startOffset);
    reRenderLineAt(idx);
    placeCaret(idx, Math.min(offset, raw.length));
    emitChange();
  };

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    root.removeEventListener("keydown", onKeyDown);
    root.removeEventListener("beforeinput", onBeforeInput);
    root.removeEventListener("input", handleInput);
    root.removeEventListener("compositionstart", onCompositionStart);
    root.removeEventListener("compositionend", onCompositionEnd);
    root.removeEventListener("mousedown", onMousedown);
    root.removeEventListener("click", onClick);
    root.removeEventListener("focus", onFocus);
    root.removeEventListener("blur", onBlur);
    root.removeEventListener("paste", onPaste);
    document.removeEventListener("selectionchange", onSelectionChange);
  };

  return {
    element: root,
    getValue,
    setValue(md: string, opts: { silent?: boolean } = {}): void {
      lines = normalizedText(md ?? "").replace(/\r\n?/g, "\n").split("\n");
      if (!lines.length) lines = [""];
      renderAll();
      lastSelectionSig = "";
      if (!opts.silent) emitChange();
    },
    focus,
    blur(): void {
      root.blur();
    },
    getActiveLineContext,
    getSelectionInfo,
    setSelection(index: number, start: number, end?: number): void {
      placeCaret(index, start, end);
      lastSelectionSig = "";
    },
    replaceActiveLine(line: string, caret: number): void {
      const info = selectionInfo();
      const idx = info ? info.startIndex : Math.max(0, lastCaret.index);
      if (idx < 0 || idx >= lines.length) return;
      pushUndo(null);
      options.onBeforeChange?.(true);
      lines[idx] = normalizedText(line);
      reRenderLineAt(idx);
      placeCaret(idx, Math.max(0, Math.min(caret, lines[idx].length)));
      lastSelectionSig = "";
      emitChange();
    },
    applyCommand(cmd: MarkdownCommand | string): void {
      const info = selectionInfo();
      if (!info) return;
      const idx = info.startIndex;
      const start = info.startOffset;
      const end = info.startIndex === info.endIndex ? info.endOffset : lines[idx].length;
      const res = applyMarkdownCommand(lines[idx], start, end, cmd);
      if (res.line === lines[idx] && res.start === start && res.end === end) return;
      pushUndo(null);
      options.onBeforeChange?.(true);
      lines[idx] = res.line;
      reRenderLineAt(idx);
      placeCaret(idx, res.start, res.end);
      lastSelectionSig = "";
      emitChange();
    },
    getFormatState,
    getCaretRect(): DOMRect | null {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      if (!root.contains(range.startContainer)) return null;
      let rect = range.getBoundingClientRect();
      if ((!rect || (rect.width === 0 && rect.height === 0)) && range.startContainer instanceof Node) {
        const line = lineFromNode(range.startContainer);
        if (line) rect = line.getBoundingClientRect();
      }
      return rect || null;
    },
    sync,
    destroy,
  };
}
