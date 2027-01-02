/**
 * Atajos Markdown para bloques de texto enriquecido (sin dependencias):
 *   # texto   → <h1>        ## texto → <h2>
 *   - texto / * texto → lista con viñetas  1. texto → lista numerada
 *   > texto   → cita
 *   **negrita**, __negrita__, *cursiva*, _cursiva_, ~~tachado~~
 * Se aplica al escribir y también al salir del bloque (focusout), de modo que
 * el HTML saneado que se guarda ya está renderizado.
 */

type LineKind = "h1" | "h2" | "blockquote" | "ul" | "ol";

interface LinePrefix {
  kind: LineKind;
  prefixLen: number;
}

interface LineInfo extends LinePrefix {
  rest: string;
}

const INLINE_RE = /(?<![\p{L}\p{N}])(\*\*|__|~~|\*|_)([^\s](?:[^\n]*?[^\s])?)\1(?![\p{L}\p{N}])/gu;

function matchLinePrefix(text: string): LinePrefix | null {
  if (text.startsWith("## ")) return { kind: "h2", prefixLen: 3 };
  if (text.startsWith("# ")) return { kind: "h1", prefixLen: 2 };
  if (text.startsWith("- ") || text.startsWith("* ")) return { kind: "ul", prefixLen: 2 };
  if (text.startsWith("1. ")) return { kind: "ol", prefixLen: 3 };
  if (text.startsWith("> ")) return { kind: "blockquote", prefixLen: 2 };
  return null;
}

function normalizedText(text: string): string {
  return text.replace(/\u00a0/g, " ");
}

function textNodes(root: Node): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    out.push(node as Text);
    node = walker.nextNode();
  }
  return out;
}

function textLength(node: Node): number {
  return (node.textContent || "").length;
}

function getCaretOffset(root: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  const pre = range.cloneRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length;
}

function placeCaretInElement(el: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  const nodes = textNodes(el);
  if (nodes.length === 0) {
    range.selectNodeContents(el);
    range.collapse(true);
  } else {
    let remaining = Math.max(0, offset);
    let placed = false;
    for (const node of nodes) {
      const len = node.data.length;
      if (remaining <= len) {
        range.setStart(node, remaining);
        range.collapse(true);
        placed = true;
        break;
      }
      remaining -= len;
    }
    if (!placed) {
      const last = nodes[nodes.length - 1];
      range.setStart(last, last.data.length);
      range.collapse(true);
    }
  }
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretAtOffset(root: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (offset <= 0) {
    const first = root.firstElementChild;
    if (!root.textContent && first) {
      range.selectNodeContents(first);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
  }
  const nodes = textNodes(root);
  if (nodes.length === 0) {
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }
  let remaining = Math.max(0, offset);
  for (const node of nodes) {
    const len = node.data.length;
    if (remaining <= len) {
      range.setStart(node, remaining);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= len;
  }
  const last = nodes[nodes.length - 1];
  range.setStart(last, last.data.length);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function currentLineNode(root: HTMLElement): Node | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let node: Node | null = sel.getRangeAt(0).startContainer;
  if (!node || !root.contains(node)) return null;
  if (node === root) {
    const range = sel.getRangeAt(0);
    const child = root.childNodes[range.startOffset];
    return child && child.parentNode === root ? child : null;
  }
  while (node && node.parentNode !== root) node = node.parentNode;
  return node && node.parentNode === root ? node : null;
}

function lineInfo(node: Node): LineInfo | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = normalizedText((node as Text).data);
    const prefix = matchLinePrefix(text);
    return prefix ? { ...prefix, rest: text.slice(prefix.prefixLen) } : null;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag !== "div" && tag !== "p") return null;
  const text = normalizedText(el.textContent || "");
  const prefix = matchLinePrefix(text);
  return prefix ? { ...prefix, rest: text.slice(prefix.prefixLen) } : null;
}

function buildLineElement(info: LineInfo): { outer: HTMLElement; target: HTMLElement } {
  if (info.kind === "ul" || info.kind === "ol") {
    const list = document.createElement(info.kind);
    const li = document.createElement("li");
    if (info.rest) li.textContent = info.rest;
    else li.appendChild(document.createElement("br"));
    list.appendChild(li);
    return { outer: list, target: li };
  }
  const el = document.createElement(info.kind);
  if (info.rest) el.textContent = info.rest;
  else el.appendChild(document.createElement("br"));
  return { outer: el, target: el };
}

function textLengthBefore(root: HTMLElement, node: Node): number {
  let total = 0;
  for (const child of Array.from(root.childNodes)) {
    if (child === node) break;
    total += textLength(child);
  }
  return total;
}

function replaceLine(root: HTMLElement, node: Node, info: LineInfo, caretOffset: number | null): HTMLElement {
  const lineStart = textLengthBefore(root, node);
  const { outer, target } = buildLineElement(info);
  root.replaceChild(outer, node);
  if (caretOffset !== null && caretOffset >= lineStart && caretOffset <= lineStart + textLength(outer) + info.prefixLen) {
    const local = Math.max(0, caretOffset - lineStart - info.prefixLen);
    placeCaretInElement(target, local);
  }
  return target;
}

interface InlineConversion {
  fragment: DocumentFragment;
  textLength: number;
  mappedCaret: number | null;
  changed: boolean;
}

function tagForMarker(marker: string): "strong" | "em" | "s" {
  if (marker === "**" || marker === "__") return "strong";
  if (marker === "~~") return "s";
  return "em";
}

function convertInlineText(text: string, localCaret: number | null): InlineConversion {
  const fragment = document.createDocumentFragment();
  let changed = false;
  let lastIndex = 0;
  let newLen = 0;
  let mappedCaret: number | null = null;
  let caretMapped = false;
  INLINE_RE.lastIndex = 0;
  let match = INLINE_RE.exec(text);
  while (match) {
    const matchStart = match.index;
    const raw = match[0];
    const marker = match[1];
    const content = match[2];
    const openLen = marker.length;
    const contentStart = matchStart + openLen;
    const contentEnd = contentStart + content.length;
    const matchEnd = matchStart + raw.length;
    if (matchStart > lastIndex) {
      const plain = text.slice(lastIndex, matchStart);
      fragment.appendChild(document.createTextNode(plain));
      if (!caretMapped && localCaret !== null && localCaret >= lastIndex && localCaret <= matchStart) {
        mappedCaret = newLen + (localCaret - lastIndex);
        caretMapped = true;
      }
      newLen += plain.length;
    }
    if (!caretMapped && localCaret !== null && localCaret >= matchStart && localCaret <= matchEnd) {
      if (localCaret <= contentStart) mappedCaret = newLen;
      else if (localCaret >= contentEnd) mappedCaret = newLen + content.length;
      else mappedCaret = newLen + (localCaret - contentStart);
      caretMapped = true;
    }
    const tag = tagForMarker(marker);
    const el = document.createElement(tag);
    el.textContent = content;
    fragment.appendChild(el);
    newLen += content.length;
    changed = true;
    lastIndex = matchEnd;
    match = INLINE_RE.exec(text);
  }
  if (!changed) {
    return { fragment, textLength: text.length, mappedCaret: localCaret, changed: false };
  }
  if (lastIndex < text.length) {
    const tail = text.slice(lastIndex);
    fragment.appendChild(document.createTextNode(tail));
    if (!caretMapped && localCaret !== null && localCaret >= lastIndex) {
      mappedCaret = newLen + (localCaret - lastIndex);
      caretMapped = true;
    }
    newLen += tail.length;
  }
  if (!caretMapped && localCaret !== null) mappedCaret = newLen;
  return { fragment, textLength: newLen, mappedCaret, changed: true };
}

function applyInline(root: HTMLElement, caretOffset: number | null): boolean {
  const nodes = textNodes(root);
  if (nodes.length === 0) return false;
  const totalOld = nodes.reduce((sum, n) => sum + n.data.length, 0);
  let oldStart = 0;
  let newBefore = 0;
  let changed = false;
  let caretMapped = false;
  let newCaret = 0;
  for (const node of nodes) {
    const oldLen = node.data.length;
    const localCaret =
      caretOffset !== null && !caretMapped && caretOffset >= oldStart && caretOffset <= oldStart + oldLen
        ? caretOffset - oldStart
        : null;
    const parentTag = node.parentElement?.tagName.toLowerCase() || "";
    const skip = parentTag === "a" || parentTag === "strong" || parentTag === "em" || parentTag === "s";
    if (!skip && node.data.length > 0 && (node.data.includes("*") || node.data.includes("_") || node.data.includes("~"))) {
      const res = convertInlineText(node.data, localCaret);
      if (res.changed) {
        if (localCaret !== null) {
          newCaret = newBefore + (res.mappedCaret ?? res.textLength);
          caretMapped = true;
        }
        const parent = node.parentNode;
        if (parent) parent.replaceChild(res.fragment, node);
        newBefore += res.textLength;
        oldStart += oldLen;
        changed = true;
        continue;
      }
    }
    if (localCaret !== null) {
      newCaret = newBefore + localCaret;
      caretMapped = true;
    }
    newBefore += oldLen;
    oldStart += oldLen;
  }
  if (changed && caretOffset !== null && caretMapped) {
    const totalNew = textNodes(root).reduce((sum, n) => sum + n.data.length, 0);
    placeCaretAtOffset(root, Math.min(newCaret, totalNew));
  } else if (changed && caretOffset !== null && totalOld === 0) {
    placeCaretAtOffset(root, 0);
  }
  return changed;
}

/**
 * Aplica los atajos Markdown dentro del bloque editable.
 * `finalize` convierte todas las líneas (al salir del bloque) sin depender del caret.
 */
export function applyRichMarkdown(root: HTMLElement, opts: { finalize?: boolean } = {}): boolean {
  let changed = false;
  const sel = window.getSelection();
  const hasCaret = Boolean(sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).startContainer));
  const initialCaret = hasCaret ? getCaretOffset(root) : null;

  if (opts.finalize) {
    for (const node of Array.from(root.childNodes)) {
      const info = lineInfo(node);
      if (!info) continue;
      const { outer } = buildLineElement(info);
      root.replaceChild(outer, node);
      changed = true;
    }
  } else {
    const line = currentLineNode(root);
    if (line) {
      const info = lineInfo(line);
      if (info) {
        replaceLine(root, line, info, hasCaret ? initialCaret : null);
        changed = true;
      }
    }
  }

  const caretAfterLines = opts.finalize ? null : hasCaret ? getCaretOffset(root) : null;
  if (applyInline(root, caretAfterLines)) changed = true;
  return changed;
}

/** Convierte el texto Markdown de una línea a HTML (utilidad para pruebas). */
export function markdownTextToHtml(text: string): string {
  const div = document.createElement("div");
  const prefix = matchLinePrefix(text);
  if (prefix) {
    const { outer } = buildLineElement({ ...prefix, rest: text.slice(prefix.prefixLen) });
    div.appendChild(outer);
  } else {
    div.appendChild(document.createTextNode(text));
  }
  applyInline(div, null);
  return div.innerHTML;
}
