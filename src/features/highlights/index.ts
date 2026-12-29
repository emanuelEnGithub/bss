/**
 * Selección nativa de texto + barra flotante (MAS) de resaltados.
 * Resaltados múltiples por versículo: uno de versículo completo (`scope: "verse"`)
 * y varios de frase (`scope: "phrase"`). No bloquea la selección nativa.
 */
import {
  HL_COLORS,
  HL_COLOR_LABELS,
  formatCiteMarkdown,
  formatCopyText,
  hasPhraseInRange,
  normalizeHighlights,
  phraseMarks,
  removePhraseInRange,
  removeVerseHighlight,
  toggleHighlight,
  type Highlight,
} from "../../core/highlights.ts";
import { loadHighlightsFor, saveHighlightsFor } from "../../core/highlightStore.ts";
import { loadWordNotesFor } from "../../core/wordNoteStore.ts";
import { sliceVerseText, wordNoteRanges } from "../../core/wordNotes.ts";
import { escapeHtml, refForSegment, versionLabel } from "../../app/data.ts";
import { registerInit } from "../../app/registry.ts";
import { on } from "../../app/bus.ts";
import { state } from "../../app/state.ts";
import { icon } from "../../ui/icons.ts";
import { initWordNoteCard, openWordNoteForRange } from "../../ui/wordNoteCard.ts";

const COLOR_LABELS: Record<string, string> = HL_COLOR_LABELS;

interface SelectionInfo {
  segmentId: string;
  el: HTMLElement;
  start: number;
  end: number;
  text: string;
}

let bar: HTMLElement | null = null;
let pending: SelectionInfo | null = null;
let hideGuardUntil = 0;
let debounceId = 0;

function marksFor(segmentId: string, length: number): Highlight[] {
  return normalizeHighlights(loadHighlightsFor(state.currentVersionId, segmentId), length);
}

function writeMarks(segmentId: string, marks: Highlight[]): void {
  saveHighlightsFor(state.currentVersionId, segmentId, marks);
}

/**
 * Pinta el resaltado de versículo (fondo), los de frase (`<mark>`) y los rangos
 * de notas de palabra (subrayado `.word-note-mark`), sin duplicar.
 */
function applyVerseMarks(el: HTMLElement, segmentId: string): void {
  const text = el.textContent || "";
  const marks = marksFor(segmentId, text.length);
  const verse = marks.find((h) => h.scope === "verse");
  if (verse?.color) el.dataset.verseHl = verse.color;
  else delete el.dataset.verseHl;
  const phrases = phraseMarks(marks);
  const wordNotes = loadWordNotesFor(state.currentVersionId, segmentId);
  if (!phrases.length && !wordNotes.length) {
    if (el.querySelector("mark.phrase-mark, span.word-note-mark")) el.textContent = text;
    return;
  }
  el.innerHTML = sliceVerseText(text, phrases, wordNoteRanges(wordNotes, text.length))
    .map((slice) => {
      let html = escapeHtml(slice.text);
      for (const noteId of slice.wordNoteIds) {
        html = `<span class="word-note-mark" data-word-note-id="${escapeHtml(
          noteId
        )}" role="button" tabindex="0" title="Nota de palabra">${html}</span>`;
      }
      if (slice.color) html = `<mark class="phrase-mark" data-color="${escapeHtml(slice.color)}">${html}</mark>`;
      return html;
    })
    .join("");
}

function restoreVerseMarks(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("#verses-container .verse").forEach((verse) => {
    const segmentId = verse.getAttribute("data-segment-id");
    const textEl = verse.querySelector<HTMLElement>(".verse-text");
    if (segmentId && textEl) applyVerseMarks(textEl, segmentId);
  });
}

function updateVerseHlButtons(verse: HTMLElement, segmentId: string): void {
  const verseMark = loadHighlightsFor(state.currentVersionId, segmentId).find((h) => h.scope === "verse");
  verse.querySelectorAll<HTMLElement>("[data-verse-hl]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(!!verseMark && verseMark.color === btn.getAttribute("data-verse-hl")));
  });
  const removeBtn = verse.querySelector<HTMLButtonElement>("[data-verse-hl-remove]");
  if (removeBtn) removeBtn.disabled = !verseMark;
}

function onVerseHlClick(e: Event): void {
  const target = e.target as Element;
  const colorBtn = target.closest<HTMLElement>("[data-verse-hl]");
  const removeBtn = target.closest<HTMLElement>("[data-verse-hl-remove]");
  if (!colorBtn && !removeBtn) return;
  const btn = (colorBtn || removeBtn) as HTMLElement;
  const segmentId = btn.getAttribute("data-segment-id") || "";
  const verse = btn.closest<HTMLElement>(".verse");
  const textEl = verse?.querySelector<HTMLElement>(".verse-text");
  if (!segmentId || !verse || !textEl) return;
  const text = textEl.textContent || "";
  const marks = marksFor(segmentId, text.length);
  let next: Highlight[];
  if (colorBtn) {
    const color = colorBtn.getAttribute("data-verse-hl") || "";
    next = toggleHighlight(marks, { scope: "verse", color, text }, text.length);
  } else {
    // Sin resaltado de versículo: no-op explícito (el botón ya está deshabilitado).
    if (!marks.some((h) => h.scope === "verse")) {
      updateVerseHlButtons(verse, segmentId);
      return;
    }
    next = removeVerseHighlight(marks, text.length);
  }
  writeMarks(segmentId, next);
  applyVerseMarks(textEl, segmentId);
  updateVerseHlButtons(verse, segmentId);
}

function elementOf(node: Node): HTMLElement | null {
  if (node.nodeType === Node.ELEMENT_NODE) return node as HTMLElement;
  return node.parentElement;
}

function readSelection(): SelectionInfo | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const text = sel.toString();
  if (!text.trim()) return null;
  const range = sel.getRangeAt(0);
  const startEl = elementOf(range.startContainer);
  const endEl = elementOf(range.endContainer);
  if (!startEl || !endEl) return null;
  if (startEl.closest("input, textarea, [contenteditable='true']")) return null;
  const verseText = startEl.closest<HTMLElement>("#verses-container .verse-text");
  if (!verseText || endEl.closest(".verse-text") !== verseText) return null;
  const pre = document.createRange();
  pre.selectNodeContents(verseText);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const length = range.toString().length;
  if (length < 1) return null;
  const segmentId = verseText.closest<HTMLElement>("[data-segment-id]")?.getAttribute("data-segment-id") || "";
  if (!segmentId) return null;
  return { segmentId, el: verseText, start, end: start + length, text: range.toString() };
}

function ensureBar(): HTMLElement {
  if (bar) return bar;
  bar = document.createElement("div");
  bar.id = "mas-bar";
  bar.className = "mas-bar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Resaltar texto");
  const colors = HL_COLORS.map(
    (color) =>
      `<button type="button" class="mas-btn mas-color" data-hl="color-${color}" data-color="${color}" aria-label="Resaltar ${COLOR_LABELS[color]}" style="--hl:${color}"><span class="mas-dot" aria-hidden="true"></span></button>`
  ).join("");
  bar.innerHTML = `${colors}
    <span class="mas-divider" aria-hidden="true"></span>
    <button type="button" class="mas-btn" data-hl="copy" aria-label="Copiar texto y referencia" title="Copiar texto y referencia">${icon("content_copy")}</button>
    <button type="button" class="mas-btn" data-hl="cite" aria-label="Citar en Markdown" title="Citar en Markdown">${icon("format_quote")}</button>
    <button type="button" class="mas-btn" data-hl="wordnote" aria-label="Nota de palabra" title="Nota de palabra">${icon("bookmark_add")}</button>
    <button type="button" class="mas-btn" data-hl="remove" aria-label="Quitar resaltado" hidden>${icon("delete")}</button>
    <button type="button" class="mas-btn mas-close" data-hl="close" aria-label="Cerrar">${icon("close")}</button>
    <span class="mas-status" role="status" aria-live="polite"></span>`;
  document.body.appendChild(bar);

  // pointerdown (no click): conserva la selección y actúa antes de que Android la colapse.
  bar.addEventListener("pointerdown", (e) => {
    const btn = (e.target as Element).closest<HTMLElement>("[data-hl]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    hideGuardUntil = Date.now() + 600;
    runBarAction(btn.dataset.hl || "");
  });
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const btn = (e.target as Element).closest<HTMLElement>("[data-hl]");
    if (!btn) return;
    e.preventDefault();
    hideGuardUntil = Date.now() + 600;
    runBarAction(btn.dataset.hl || "");
  });
  return bar;
}

function flashStatus(message: string): void {
  const status = bar?.querySelector<HTMLElement>(".mas-status");
  if (!status) return;
  status.textContent = message;
  window.setTimeout(() => {
    if (status.textContent === message) status.textContent = "";
  }, 1400);
}

async function copyText(text: string, okMessage: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flashStatus(okMessage);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      flashStatus(okMessage);
    } catch {
      flashStatus("No se pudo copiar");
    }
    ta.remove();
  }
}

function referenceLabel(info: SelectionInfo): string {
  const ref = refForSegment(info.segmentId);
  return `${ref || info.segmentId} (${versionLabel()})`;
}

function plainCopyText(info: SelectionInfo): string {
  return formatCopyText(info.text, referenceLabel(info));
}

function citeText(info: SelectionInfo): string {
  return formatCiteMarkdown(info.text, referenceLabel(info));
}

function hideBar(clearSelection = false): void {
  pending = null;
  if (bar) {
    bar.hidden = true;
    bar.classList.remove("open");
  }
  if (clearSelection) window.getSelection()?.removeAllRanges();
}

function showBar(info: SelectionInfo): void {
  pending = info;
  const el = ensureBar();
  const text = info.el.textContent || "";
  const existing = hasPhraseInRange(marksFor(info.segmentId, text.length), info.start, info.end);
  const removeBtn = el.querySelector<HTMLElement>("[data-hl='remove']");
  if (removeBtn) {
    removeBtn.hidden = !existing;
    (removeBtn as HTMLButtonElement).disabled = !existing;
  }
  el.hidden = false;
  el.classList.add("open");
}

function runBarAction(action: string): void {
  const info = pending;
  if (!info) return;
  if (action === "close") {
    hideBar(true);
    return;
  }
  const text = info.el.textContent || "";
  if (action === "copy") {
    void copyText(plainCopyText(info), "Copiado");
    hideBar(true);
    return;
  }
  if (action === "cite") {
    void copyText(citeText(info), "Cita copiada");
    hideBar(true);
    return;
  }
  if (action === "wordnote") {
    const { segmentId, start, end, text: selected } = info;
    hideBar(true);
    void openWordNoteForRange(segmentId, start, end, selected);
    return;
  }
  if (action === "remove") {
    const marks = marksFor(info.segmentId, text.length);
    const next = removePhraseInRange(marks, info.start, info.end, text.length);
    if (next.length !== marks.length) {
      writeMarks(info.segmentId, next);
      applyVerseMarks(info.el, info.segmentId);
    }
    hideBar(true);
    return;
  }
  if (action.startsWith("color-")) {
    const color = action.slice("color-".length);
    if (!HL_COLORS.includes(color as (typeof HL_COLORS)[number])) return;
    const marks = marksFor(info.segmentId, text.length);
    const next = toggleHighlight(
      marks,
      { scope: "phrase", start: info.start, end: info.end, color, text: info.text },
      text.length
    );
    writeMarks(info.segmentId, next);
    applyVerseMarks(info.el, info.segmentId);
    hideBar(true);
  }
}

function scheduleSelectionCheck(): void {
  window.clearTimeout(debounceId);
  debounceId = window.setTimeout(() => {
    if (Date.now() < hideGuardUntil) return;
    const info = readSelection();
    if (info) showBar(info);
    else if (bar && !bar.hidden && !bar.matches(":hover")) hideBar();
  }, 80);
}

export function initHighlights(): void {
  ensureBar();
  initWordNoteCard();
  document.addEventListener("selectionchange", scheduleSelectionCheck);
  document.addEventListener("pointerup", scheduleSelectionCheck, { passive: true });
  document.addEventListener("touchend", scheduleSelectionCheck, { passive: true });
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    if (bar?.contains(target)) return;
    if (!target.closest(".verse-text")) hideBar();
  });

  const verses = document.getElementById("verses-container");
  verses?.addEventListener("click", onVerseHlClick);

  // Mitigación del menú nativo (Android/escritorio): solo bloquea el contextmenu
  // cuando hay una selección activa dentro del texto; no afecta la selección normal.
  // En WebView antiguos el menú nativo puede seguir apareciendo; por eso el MAS es
  // fijo abajo y centrado (ver .mas-bar) para no solaparse con él.
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== "function") return;
    if (!target.closest("#verses-container .verse-text")) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) e.preventDefault();
  });

  const canvas = document.getElementById("reading-canvas");
  canvas?.addEventListener("scroll", () => hideBar(), { passive: true });

  on("chapter:loaded", () => {
    hideBar();
    requestAnimationFrame(() => restoreVerseMarks());
  });
  on("verse:selected", () => requestAnimationFrame(() => restoreVerseMarks()));
  on("version:changed", () => hideBar());
  on("wordnotes:changed", () => requestAnimationFrame(() => restoreVerseMarks()));

  const sheet = document.getElementById("bottom-sheet");
  if (sheet) {
    new MutationObserver(() => {
      if (sheet.classList.contains("open")) hideBar();
    }).observe(sheet, { attributes: true, attributeFilter: ["class"] });
  }
  restoreVerseMarks();
}

export function register(): void {
  registerInit(initHighlights);
}
