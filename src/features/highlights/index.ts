/**
 * Selección propia dentro de .verse-text (sin menú nativo del sistema), MAS
 * flotante (6 colores pastel, copiar, buscar, marcador y cerrar) y resaltado
 * por rangos de caracteres persistido en IndexedDB (`highlights`).
 */
import {
  HL_COLORS,
  HL_COLOR_LABELS,
  colorForRange,
  formatCopyText,
  normalizeRanges,
  removeHighlight,
  toggleColor,
  wordRangeAt,
  type HighlightRange,
} from "../../core/highlights.ts";
import {
  ensureHighlightsLoaded,
  loadHighlightRanges,
  saveHighlightRanges,
} from "../../core/highlightStore.ts";
import { loadWordNotesFor } from "../../core/wordNoteStore.ts";
import { sliceVerseText, wordNoteRanges } from "../../core/wordNotes.ts";
import { escapeHtml, refForSegment, versionLabel } from "../../app/data.ts";
import { hasAction, registerInit, runAction } from "../../app/registry.ts";
import { isSingleWordSelection } from "../../core/dictionarySearch.ts";
import { on } from "../../app/bus.ts";
import { state } from "../../app/state.ts";
import { icon } from "../../ui/icons.ts";
import { initWordNoteCard, openWordNoteForRange } from "../../ui/wordNoteCard.ts";
import "./styles.css";

const LONG_PRESS_MS = 400;
const TOUCH_CANCEL_PX = 10;
const MOUSE_DRAG_PX = 4;
const CLICK_GUARD_MS = 450;

interface VerseSelection {
  segmentId: string;
  textEl: HTMLElement;
  start: number;
  end: number;
}

interface Gesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  textEl: HTMLElement;
  segmentId: string;
  anchor: number;
  wordStart: number;
  wordEnd: number;
  active: boolean;
}

let bar: HTMLElement | null = null;
let selection: VerseSelection | null = null;
let gesture: Gesture | null = null;
let pressTimer = 0;
let suppressClickUntil = 0;
let statusTimer = 0;

/* ---------- Resaltados por rangos: datos y pintado ---------- */

function containerOf(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>(".verses-container") ?? null;
}

function versionIdFor(el: Element | null): string {
  return containerOf(el)?.dataset.versionId || state.currentVersionId;
}

function bookFileFor(el: Element | null): string | null {
  const container = containerOf(el);
  return container?.dataset.bookFile || state.selectedBookFile;
}

function chapterFor(el: Element | null): number | null {
  const raw = containerOf(el)?.dataset.chapter;
  if (raw) {
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return state.selectedChapter;
}

function rangesFor(segmentId: string, length: number, versionId: string = state.currentVersionId): HighlightRange[] {
  return normalizeRanges(loadHighlightRanges(versionId, segmentId), length);
}

function writeRanges(
  segmentId: string,
  ranges: HighlightRange[],
  length: number,
  versionId: string = state.currentVersionId,
  bookFile: string | null = state.selectedBookFile,
  chapter: number | null = state.selectedChapter
): HighlightRange[] {
  const clean = normalizeRanges(ranges, length);
  saveHighlightRanges(versionId, segmentId, clean, { bookFile, chapter });
  return clean;
}

function renderSelectionChunk(
  text: string,
  start: number,
  end: number,
  sel: { start: number; end: number } | null
): string {
  if (end <= start) return "";
  if (!sel || end <= sel.start || start >= sel.end) return escapeHtml(text.slice(start, end));
  const points = new Set<number>([start, end]);
  if (sel.start > start && sel.start < end) points.add(sel.start);
  if (sel.end > start && sel.end < end) points.add(sel.end);
  const sorted = [...points].sort((a, b) => a - b);
  let html = "";
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const chunk = escapeHtml(text.slice(a, b));
    if (a >= sel.start && b <= sel.end) html += `<span class="sel">${chunk}</span>`;
    else html += chunk;
  }
  return html;
}

/**
 * Pinta el resaltado por rangos (`<mark class="phrase-mark hl hl-{color}">`),
 * los subrayados de notas de palabra (`.word-note-mark`, dentro del mark si
 * coinciden) y la selección propia (`.sel`), conservando los offsets del texto.
 */
function paintVerse(
  textEl: HTMLElement,
  segmentId: string,
  sel: VerseSelection | null = selection
): void {
  const text = textEl.textContent || "";
  const len = text.length;
  const versionId = versionIdFor(textEl);
  const phrases = rangesFor(segmentId, len, versionId).map((r) => ({ start: r.start, end: r.end, color: r.color }));
  const wordRanges = wordNoteRanges(loadWordNotesFor(versionId, segmentId), len);
  const selRange =
    sel && sel.segmentId === segmentId && sel.textEl === textEl
      ? { start: sel.start, end: sel.end }
      : null;
  let html = "";
  let cursor = 0;
  for (const slice of sliceVerseText(text, phrases, wordRanges)) {
    const start = cursor;
    const end = cursor + slice.text.length;
    cursor = end;
    let chunk = renderSelectionChunk(text, start, end, selRange);
    for (const noteId of slice.wordNoteIds) {
      chunk = `<span class="word-note-mark" data-word-note-id="${escapeHtml(
        noteId
      )}" role="button" tabindex="0" title="Nota de palabra">${chunk}</span>`;
    }
    if (slice.color) {
      chunk = `<mark class="phrase-mark hl hl-${escapeHtml(slice.color)}" data-color="${escapeHtml(
        slice.color
      )}">${chunk}</mark>`;
    }
    html += chunk;
  }
  textEl.innerHTML = html;
}

function updateVerseHlButtons(verse: HTMLElement, segmentId: string, textEl?: HTMLElement | null): void {
  const el = textEl || verse.querySelector<HTMLElement>(".verse-text");
  const length = (el?.textContent || "").length;
  const ranges = rangesFor(segmentId, length, versionIdFor(el || verse));
  const active = colorForRange(ranges, { start: 0, end: length }, length);
  verse.querySelectorAll<HTMLElement>("[data-verse-hl]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(!!active && active === btn.getAttribute("data-verse-hl")));
  });
  const removeBtn = verse.querySelector<HTMLButtonElement>("[data-verse-hl-remove]");
  if (removeBtn) removeBtn.disabled = !active;
}

function restoreVerseMarks(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>(".verses-container .verse").forEach((verse) => {
    const segmentId = verse.getAttribute("data-segment-id");
    const textEl = verse.querySelector<HTMLElement>(".verse-text");
    if (!segmentId || !textEl) return;
    paintVerse(textEl, segmentId, selection && selection.textEl === textEl ? selection : null);
    updateVerseHlButtons(verse, segmentId, textEl);
  });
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
  const len = text.length;
  if (!len) return;
  const full = { start: 0, end: len };
  const versionId = versionIdFor(textEl);
  const ranges = rangesFor(segmentId, len, versionId);
  let next: HighlightRange[];
  if (colorBtn) {
    const color = colorBtn.getAttribute("data-verse-hl") || "";
    next = toggleColor(ranges, full, color, len);
  } else {
    if (colorForRange(ranges, full, len) === null) {
      updateVerseHlButtons(verse, segmentId, textEl);
      return;
    }
    next = removeHighlight(ranges, full, len);
  }
  writeRanges(segmentId, next, len, versionId, bookFileFor(textEl), chapterFor(textEl));
  paintVerse(textEl, segmentId, null);
  updateVerseHlButtons(verse, segmentId, textEl);
}

/* ---------- MAS flotante ---------- */

function ensureBar(): HTMLElement {
  if (bar) return bar;
  bar = document.createElement("div");
  bar.id = "mas-bar";
  bar.className = "mas-bar";
  bar.hidden = true;
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Acciones de selección");
  const colors = HL_COLORS.map(
    (color) =>
      `<button type="button" class="mas-btn mas-color" data-hl="color-${color}" data-color="${color}" aria-pressed="false" aria-label="Resaltar en ${escapeHtml(
        HL_COLOR_LABELS[color] || color
      )}" title="${escapeHtml(HL_COLOR_LABELS[color] || color)}"><span class="mas-dot" aria-hidden="true"></span></button>`
  ).join("");
  bar.innerHTML = `
    <div class="mas-row mas-colors" role="group" aria-label="Colores de resaltado">${colors}</div>
    <span class="mas-divider" aria-hidden="true"></span>
    <div class="mas-row mas-actions" role="group" aria-label="Acciones de selección">
      <button type="button" class="mas-btn" data-hl="copy" aria-label="Copiar texto y referencia" title="Copiar">${icon("content_copy")}</button>
      <button type="button" class="mas-btn" data-hl="search" aria-label="Buscar texto seleccionado" title="Buscar">${icon("search")}</button>
      <button type="button" class="mas-btn" data-hl="wordnote" aria-label="Nota de palabra" title="Nota de palabra">${icon("bookmark_add")}</button>
      <button type="button" class="mas-btn mas-dict" data-hl="dictionary" aria-label="Diccionario bíblico" title="Diccionario bíblico" hidden>${icon("menu_book", { size: 20 })}<span class="mas-dict-label">Diccionario bíblico</span></button>
      <button type="button" class="mas-btn mas-close" data-hl="close" aria-label="Cerrar selección" title="Cerrar">${icon("close")}</button>
    </div>
    <span class="mas-status" role="status" aria-live="polite"></span>`;
  document.body.appendChild(bar);
  bar.addEventListener("click", (e) => {
    const btn = (e.target as Element).closest<HTMLElement>("[data-hl]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    runBarAction(btn.dataset.hl || "");
  });
  bar.addEventListener("pointerdown", (e) => e.stopPropagation());
  bar.addEventListener("contextmenu", (e) => e.preventDefault());
  return bar;
}

function flashStatus(message: string): void {
  const status = bar?.querySelector<HTMLElement>(".mas-status");
  if (!status) return;
  status.textContent = message;
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => {
    if (status.textContent === message) status.textContent = "";
  }, 1800);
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

function referenceLabel(segmentId: string, el?: Element | null): string {
  const ref = refForSegment(segmentId);
  return `${ref || segmentId} (${versionLabel(versionIdFor(el || null))})`;
}

function selectedText(sel: VerseSelection): string {
  return (sel.textEl.textContent || "").slice(sel.start, sel.end);
}

function updateBarState(): void {
  if (!bar || !selection) return;
  const text = selection.textEl.textContent || "";
  const len = text.length;
  const ranges = rangesFor(selection.segmentId, len, versionIdFor(selection.textEl));
  const active = colorForRange(ranges, { start: selection.start, end: selection.end }, len);
  bar.querySelectorAll<HTMLElement>("[data-color]").forEach((btn) => {
    const color = btn.getAttribute("data-color") || "";
    const isActive = active === color;
    btn.setAttribute("aria-pressed", String(isActive));
    btn.classList.toggle("is-active", isActive);
  });
  // El diccionario solo aparece con una selección de una sola palabra.
  const dictBtn = bar.querySelector<HTMLElement>('[data-hl="dictionary"]');
  if (dictBtn) dictBtn.hidden = !isSingleWordSelection(selectedText(selection));
}

function showBar(): void {
  if (!selection) return;
  const el = ensureBar();
  updateBarState();
  el.hidden = false;
  el.classList.add("open");
  syncSelectingFlag();
}

function hideBar(): void {
  if (!bar) return;
  bar.hidden = true;
  bar.classList.remove("open");
  const status = bar.querySelector<HTMLElement>(".mas-status");
  if (status) status.textContent = "";
  window.clearTimeout(statusTimer);
}

function runBarAction(action: string): void {
  const sel = selection;
  if (!sel) return;
  if (action === "close") {
    clearSelection();
    return;
  }
  const text = selectedText(sel);
  const len = (sel.textEl.textContent || "").length;
  if (action === "copy") {
    void copyText(formatCopyText(text, referenceLabel(sel.segmentId, sel.textEl)), "Copiado");
    return;
  }
  if (action === "search") {
    const query = text.trim();
    clearSelection();
    if (query) runAction("search:query", query);
    return;
  }
  if (action === "wordnote") {
    const segmentId = sel.segmentId;
    const start = sel.start;
    const end = sel.end;
    clearSelection();
    void openWordNoteForRange(segmentId, start, end, text);
    return;
  }
  if (action === "dictionary") {
    const word = text.trim();
    clearSelection();
    if (word && isSingleWordSelection(word) && hasAction("dictionary:lookupWord")) {
      void runAction("dictionary:lookupWord", word);
    }
    return;
  }
  if (action.startsWith("color-")) {
    const color = action.slice("color-".length);
    if (!(HL_COLORS as readonly string[]).includes(color)) return;
    const versionId = versionIdFor(sel.textEl);
    const ranges = rangesFor(sel.segmentId, len, versionId);
    const next = toggleColor(ranges, { start: sel.start, end: sel.end }, color, len);
    writeRanges(sel.segmentId, next, len, versionId, bookFileFor(sel.textEl), chapterFor(sel.textEl));
    paintVerse(sel.textEl, sel.segmentId, sel);
    updateBarState();
  }
}

/* ---------- Motor de selección custom ---------- */

function syncSelectingFlag(): void {
  document.documentElement.classList.toggle("hl-selecting", !!selection || !!gesture?.active);
}

function cancelPressTimer(): void {
  if (pressTimer) {
    window.clearTimeout(pressTimer);
    pressTimer = 0;
  }
}

function clearSelection(repaint = true): void {
  cancelPressTimer();
  gesture = null;
  const prev = selection;
  selection = null;
  if (repaint && prev && prev.textEl.isConnected) {
    paintVerse(prev.textEl, prev.segmentId, null);
  }
  hideBar();
  syncSelectingFlag();
}

function cancelGesture(): void {
  cancelPressTimer();
  const wasActive = !!gesture?.active;
  gesture = null;
  if (wasActive) clearSelection();
  else syncSelectingFlag();
}

interface CaretPoint {
  node: Node;
  offset: number;
}

function caretPointAt(x: number, y: number): CaretPoint | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (typeof doc.caretPositionFromPoint === "function") {
    try {
      const pos = doc.caretPositionFromPoint(x, y);
      if (pos) return { node: pos.offsetNode, offset: pos.offset };
    } catch {
      /* prueba con caretRangeFromPoint */
    }
  }
  if (typeof doc.caretRangeFromPoint === "function") {
    try {
      const range = doc.caretRangeFromPoint(x, y);
      if (range) return { node: range.startContainer, offset: range.startOffset };
    } catch {
      /* sin punto de cursor */
    }
  }
  return null;
}

function caretOffsetAt(textEl: HTMLElement, clientX: number, clientY: number): number {
  const text = textEl.textContent || "";
  const len = text.length;
  if (!len) return 0;
  const rect = textEl.getBoundingClientRect();
  if (clientY < rect.top) return 0;
  if (clientY > rect.bottom) return len;
  if (clientX < rect.left) return 0;
  if (clientX > rect.right) return len;
  const point = caretPointAt(clientX, clientY);
  if (point && (point.node === textEl || textEl.contains(point.node))) {
    try {
      const range = document.createRange();
      range.selectNodeContents(textEl);
      range.setEnd(point.node, point.offset);
      const offset = range.toString().length;
      return Math.max(0, Math.min(len, offset));
    } catch {
      /* usa el extremo más cercano */
    }
  }
  return clientX < rect.left + rect.width / 2 ? 0 : len;
}

function activateGesture(g: Gesture): void {
  if (gesture !== g || g.active) return;
  cancelPressTimer();
  if (g.wordEnd <= g.wordStart) return;
  g.active = true;
  selection = {
    segmentId: g.segmentId,
    textEl: g.textEl,
    start: g.wordStart,
    end: g.wordEnd,
  };
  paintVerse(g.textEl, g.segmentId, selection);
  showBar();
  syncSelectingFlag();
}

function updateGestureAt(g: Gesture, clientX: number, clientY: number): void {
  if (gesture !== g || !g.active) return;
  const text = g.textEl.textContent || "";
  const len = text.length;
  const offset = Math.max(0, Math.min(len, caretOffsetAt(g.textEl, clientX, clientY)));
  let start: number;
  let end: number;
  if (offset < g.anchor) {
    start = offset;
    end = g.wordEnd;
  } else if (offset > g.anchor) {
    start = g.wordStart;
    end = offset;
  } else {
    start = g.wordStart;
    end = g.wordEnd;
  }
  start = Math.max(0, Math.min(len, start));
  end = Math.max(0, Math.min(len, end));
  if (end <= start) return;
  if (
    selection &&
    selection.start === start &&
    selection.end === end &&
    selection.textEl === g.textEl
  ) {
    return;
  }
  selection = { segmentId: g.segmentId, textEl: g.textEl, start, end };
  paintVerse(g.textEl, g.segmentId, selection);
  updateBarState();
  syncSelectingFlag();
}

function finishGesture(cancelled = false): void {
  cancelPressTimer();
  const g = gesture;
  gesture = null;
  if (!g) return;
  if (!g.active) {
    syncSelectingFlag();
    return;
  }
  if (cancelled) {
    clearSelection();
    return;
  }
  suppressClickUntil = Date.now() + CLICK_GUARD_MS;
  if (selection && selection.end > selection.start) {
    showBar();
    syncSelectingFlag();
  } else {
    clearSelection();
  }
}

function onPointerDown(e: PointerEvent): void {
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  if (bar && bar.contains(target)) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (!e.isPrimary) return;
  suppressClickUntil = 0;
  const textEl = target.closest<HTMLElement>(".verses-container .verse-text");
  if (!textEl) {
    if (selection || gesture) {
      if (gesture && !gesture.active) cancelGesture();
      if (selection) clearSelection();
    }
    return;
  }
  if (selection) clearSelection();
  if (gesture) cancelGesture();
  const verse = textEl.closest<HTMLElement>(".verse");
  const segmentId =
    verse?.getAttribute("data-segment-id") ||
    textEl.closest<HTMLElement>("[data-segment-id]")?.getAttribute("data-segment-id") ||
    "";
  if (!verse || !segmentId) return;
  const text = textEl.textContent || "";
  if (!text) return;
  const offset = caretOffsetAt(textEl, e.clientX, e.clientY);
  const word = wordRangeAt(text, offset);
  if (word.end <= word.start) return;
  gesture = {
    pointerId: e.pointerId,
    pointerType: e.pointerType || "mouse",
    startX: e.clientX,
    startY: e.clientY,
    textEl,
    segmentId,
    anchor: offset,
    wordStart: word.start,
    wordEnd: word.end,
    active: false,
  };
  cancelPressTimer();
  pressTimer = window.setTimeout(() => {
    pressTimer = 0;
    if (!gesture || gesture.active) return;
    activateGesture(gesture);
  }, LONG_PRESS_MS);
}

function onPointerMove(e: PointerEvent): void {
  const g = gesture;
  if (!g || e.pointerId !== g.pointerId) return;
  const dx = e.clientX - g.startX;
  const dy = e.clientY - g.startY;
  const dist = Math.hypot(dx, dy);
  if (!g.active) {
    if (g.pointerType === "mouse") {
      if (dist >= MOUSE_DRAG_PX) {
        activateGesture(g);
        if (g.active) updateGestureAt(g, e.clientX, e.clientY);
      }
    } else if (dist > TOUCH_CANCEL_PX) {
      cancelGesture();
    }
    return;
  }
  updateGestureAt(g, e.clientX, e.clientY);
}

function onPointerUp(e: PointerEvent): void {
  const g = gesture;
  if (!g || e.pointerId !== g.pointerId) return;
  finishGesture(e.type === "pointercancel");
}

function onTouchMove(e: TouchEvent): void {
  const g = gesture;
  if (!g || !g.active || g.pointerType === "mouse") return;
  e.preventDefault();
  const touch = e.touches[0] || e.changedTouches[0];
  if (touch) updateGestureAt(g, touch.clientX, touch.clientY);
}

function onTouchEnd(e: TouchEvent): void {
  const g = gesture;
  if (!g || g.pointerType === "mouse") return;
  if (g.active) finishGesture(e.type === "touchcancel");
  else {
    cancelPressTimer();
    gesture = null;
    syncSelectingFlag();
  }
}

function onDocumentClickGuard(e: MouseEvent): void {
  if (Date.now() >= suppressClickUntil) return;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function" || !target.closest(".verses-container")) return;
  suppressClickUntil = 0;
  e.preventDefault();
  e.stopImmediatePropagation();
}

function onVersesClickCapture(e: MouseEvent): void {
  if (Date.now() >= suppressClickUntil) return;
  const target = e.target as Element | null;
  if (!target || typeof target.closest !== "function" || !target.closest(".verses-container")) return;
  suppressClickUntil = 0;
  e.preventDefault();
  e.stopImmediatePropagation();
}

/* ---------- Inicialización ---------- */

export function initHighlights(): void {
  ensureBar();
  document.addEventListener("click", onDocumentClickGuard, true);
  initWordNoteCard();
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointercancel", onPointerUp, true);
  document.addEventListener("touchmove", onTouchMove, { passive: false });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("touchcancel", onTouchEnd, { passive: true });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && selection) clearSelection();
  });

  const view = document.getElementById("view-lectura");
  if (view) {
    view.addEventListener("contextmenu", (e) => {
      if ((e.target as Element | null)?.closest?.(".verses-container")) e.preventDefault();
    });
    view.addEventListener("selectstart", (e) => {
      if ((e.target as Element | null)?.closest?.(".verses-container")) e.preventDefault();
    });
    view.addEventListener("dragstart", (e) => {
      if ((e.target as Element | null)?.closest?.(".verses-container")) e.preventDefault();
    });
    view.addEventListener("click", onVerseHlClick);
    view.addEventListener("click", onVersesClickCapture, true);
  }
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as Element | null;
    if (target && typeof target.closest === "function" && target.closest(".verses-container .verse-text")) {
      e.preventDefault();
    }
  });

  document.addEventListener(
    "scroll",
    (e) => {
      const target = e.target as Element | null;
      if (!target || typeof target.closest !== "function" || !target.closest(".reading-canvas")) return;
      if (gesture) cancelGesture();
      if (selection) clearSelection();
    },
    { passive: true, capture: true }
  );
  window.addEventListener(
    "scroll",
    () => {
      if (selection) clearSelection();
    },
    { passive: true }
  );

  const repaintAfterRender = (): void => {
    clearSelection(false);
    restoreVerseMarks();
    requestAnimationFrame(() => restoreVerseMarks());
  };
  on("chapter:loaded", repaintAfterRender);
  on("verses:rendered", repaintAfterRender);
  on("verse:selected", () => {
    clearSelection(false);
    requestAnimationFrame(() => restoreVerseMarks());
  });
  on("version:changed", () => {
    clearSelection();
  });
  on("view:changed", (payload) => {
    const to = (payload as { to?: string } | undefined)?.to;
    if (to && to !== "lectura") clearSelection(false);
  });
  on("wordnotes:changed", () => requestAnimationFrame(() => restoreVerseMarks()));

  const sheet = document.getElementById("bottom-sheet");
  if (sheet) {
    new MutationObserver(() => {
      if (sheet.classList.contains("open") && selection) clearSelection();
    }).observe(sheet, { attributes: true, attributeFilter: ["class"] });
  }

  void ensureHighlightsLoaded()
    .then(() => restoreVerseMarks())
    .catch(() => restoreVerseMarks());
  restoreVerseMarks();
}

export function register(): void {
  registerInit(initHighlights);
}
