/**
 * Selección nativa de texto + barra flotante (MAS) de resaltados por frase.
 * No bloquea la selección nativa: escucha `selectionchange` y muestra la barra.
 */
import {
  HL_COLORS,
  addMark,
  marksInRange,
  normalizeMarks,
  removeMarksInRange,
  splitMarks,
  type PhraseMark,
} from "../../core/highlights.ts";
import { escapeHtml, refForSegment, versionLabel } from "../../app/data.ts";
import { registerInit } from "../../app/registry.ts";
import { on } from "../../app/bus.ts";
import { state } from "../../app/state.ts";
import { icon } from "../../ui/icons.ts";

const STORE_KEY = "bss-phrase-marks-v1";
const COLOR_LABELS: Record<string, string> = {
  yellow: "Amarillo",
  green: "Verde",
  blue: "Azul",
  pink: "Rosa",
  orange: "Naranja",
  purple: "Morado",
};

type Store = Record<string, PhraseMark[]>;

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

function loadStore(): Store {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return data && typeof data === "object" ? (data as Store) : {};
  } catch {
    return {};
  }
}

function saveStore(store: Store): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {}
}

function storeKey(segmentId: string): string {
  return `${state.currentVersionId}|${segmentId}`;
}

function marksFor(segmentId: string, length: number): PhraseMark[] {
  return normalizeMarks(loadStore()[storeKey(segmentId)] || [], length);
}

function writeMarks(segmentId: string, marks: PhraseMark[]): void {
  const store = loadStore();
  if (marks.length) store[storeKey(segmentId)] = marks;
  else delete store[storeKey(segmentId)];
  saveStore(store);
}

function applyVerseMarks(el: HTMLElement, segmentId: string): void {
  const text = el.textContent || "";
  const marks = marksFor(segmentId, text.length);
  if (!marks.length) {
    if (el.querySelector("mark.phrase-mark")) el.textContent = text;
    return;
  }
  el.innerHTML = splitMarks(text, marks)
    .map((slice) =>
      slice.color
        ? `<mark class="phrase-mark" data-color="${escapeHtml(slice.color)}">${escapeHtml(slice.text)}</mark>`
        : escapeHtml(slice.text)
    )
    .join("");
}

function restoreVerseMarks(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("#verses-container .verse").forEach((verse) => {
    const segmentId = verse.getAttribute("data-segment-id");
    const textEl = verse.querySelector<HTMLElement>(".verse-text");
    if (segmentId && textEl) applyVerseMarks(textEl, segmentId);
  });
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
    <button type="button" class="mas-btn" data-hl="copy" aria-label="Copiar selección">${icon("content_copy")}</button>
    <button type="button" class="mas-btn" data-hl="cite" aria-label="Citar selección">${icon("format_quote")}</button>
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

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    flashStatus("Copiado");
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
      flashStatus("Copiado");
    } catch {
      flashStatus("No se pudo copiar");
    }
    ta.remove();
  }
}

function citeText(info: SelectionInfo): string {
  const ref = refForSegment(info.segmentId);
  const label = `${ref || info.segmentId} (${versionLabel()})`;
  return `"${info.text.trim()}" — ${label}`;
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
  const existing = marksInRange(marksFor(info.segmentId, text.length), info.start, info.end);
  const removeBtn = el.querySelector<HTMLElement>("[data-hl='remove']");
  if (removeBtn) removeBtn.hidden = existing.length === 0;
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
    void copyText(info.text);
    hideBar(true);
    return;
  }
  if (action === "cite") {
    void copyText(citeText(info));
    hideBar(true);
    return;
  }
  if (action === "remove") {
    const marks = marksFor(info.segmentId, text.length);
    writeMarks(info.segmentId, removeMarksInRange(marks, info.start, info.end));
    applyVerseMarks(info.el, info.segmentId);
    hideBar(true);
    return;
  }
  if (action.startsWith("color-")) {
    const color = action.slice("color-".length);
    if (!HL_COLORS.includes(color as (typeof HL_COLORS)[number])) return;
    const marks = marksFor(info.segmentId, text.length);
    writeMarks(info.segmentId, addMark(marks, { start: info.start, end: info.end, color }, text.length));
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
  document.addEventListener("selectionchange", scheduleSelectionCheck);
  document.addEventListener("pointerup", scheduleSelectionCheck, { passive: true });
  document.addEventListener("touchend", scheduleSelectionCheck, { passive: true });
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    if (bar?.contains(target)) return;
    if (!target.closest(".verse-text")) hideBar();
  });

  const canvas = document.getElementById("reading-canvas");
  canvas?.addEventListener("scroll", () => hideBar(), { passive: true });

  on("chapter:loaded", () => {
    hideBar();
    requestAnimationFrame(() => restoreVerseMarks());
  });
  on("verse:selected", () => requestAnimationFrame(() => restoreVerseMarks()));
  on("version:changed", () => hideBar());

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
