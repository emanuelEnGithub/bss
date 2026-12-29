/**
 * Selector central de Lectura: panel modal con pestañas Versión → Libro → Capítulo.
 * Se apila en el historial: atrás, Escape o tap fuera lo cierran.
 */
import { icon } from "../../ui/icons.ts";
import { closeLayerFromUi, isReplayingBack, pushLayer, registerLayerCloser } from "../../app/history.ts";
import { state } from "../../app/state.ts";
import { ensureBooks, ensureVersions, bookEntry, complexityLabel, escapeHtml, versionInfo } from "../../app/data.ts";

export interface PickerHandlers {
  onVersion: (id: string) => void;
  onBook: (file: string) => void;
  onChapter: (chapter: number) => void;
}

type PickerTab = "version" | "book" | "chapter";

let handlers: PickerHandlers | null = null;
let activeTab: PickerTab = "version";
let pickerBookFile: string | null = null;
let cleanupCurrent: (() => void) | null = null;

function layer(): HTMLElement | null {
  return document.getElementById("picker-layer");
}

function removeDom(): void {
  cleanupCurrent?.();
  cleanupCurrent = null;
  layer()?.remove();
}

export function isPickerOpen(): boolean {
  return !!layer();
}

export function closePicker(): void {
  const had = !!layer();
  removeDom();
  if (had && !isReplayingBack()) closeLayerFromUi("picker");
}

registerLayerCloser("picker", () => closePicker());

function currentSummary(): string {
  const version = versionInfo()?.name || "Reina Valera 1909";
  const book = state.selectedBookFile ? bookEntry(state.selectedBookFile)?.bookName || "" : "";
  const chapter = state.selectedChapter !== null ? ` ${state.selectedChapter}` : "";
  return book ? `${version} · ${book}${chapter}` : version;
}

function versionTabHtml(): string {
  const rows = state.versions
    .map((v) => {
      const active = v.id === state.currentVersionId;
      return `<button type="button" role="option" aria-selected="${active}" class="dd-row dd-version${
        active ? " is-current" : ""
      }" data-picker-version="${escapeHtml(v.id)}">
        <span class="dd-row-label">${escapeHtml(v.name)}</span>
        <span class="dd-row-note">${escapeHtml(complexityLabel(v.complexity))} · ${v.year}</span>
        ${active ? `<span class="dd-check">${icon("check", { label: "Versión actual" })}</span>` : ""}
      </button>`;
    })
    .join("");
  return `<div class="dd-list" role="listbox" aria-label="Versiones">${rows}</div>`;
}

function bookTabHtml(): string {
  const bookFile = pickerBookFile || state.selectedBookFile || "";
  const rows = state.books
    .map((b) => {
      const active = b.file === bookFile;
      return `<button type="button" role="option" aria-selected="${active}" class="dd-row${
        active ? " is-current" : ""
      }" data-picker-book="${escapeHtml(b.file)}">
        <span class="dd-row-label">${escapeHtml(b.bookName)}</span>
        <span class="dd-row-note">${b.chapters.length} cap.</span>
      </button>`;
    })
    .join("");
  return `<div class="dd-list" role="listbox" aria-label="Libros">${rows}</div>`;
}

function chapterTabHtml(): string {
  const file = pickerBookFile || state.selectedBookFile || state.books[0]?.file || "";
  const book = bookEntry(file);
  if (!book) return `<p class="picker-empty">No hay libro seleccionado.</p>`;
  const cells = book.chapters
    .map((n) => {
      const active = file === state.selectedBookFile && n === state.selectedChapter;
      return `<button type="button" role="option" aria-selected="${active}" class="dd-cell${
        active ? " is-current" : ""
      }" data-picker-chapter="${n}">${n}</button>`;
    })
    .join("");
  return `<div class="picker-chapter-book">${escapeHtml(book.bookName)}</div>
    <div class="picker-grid" role="listbox" aria-label="Capítulos de ${escapeHtml(book.bookName)}">${cells}</div>`;
}

function render(): void {
  const root = layer();
  if (!root) return;
  root.querySelectorAll<HTMLElement>("[data-picker-tab]").forEach((btn) => {
    const active = btn.getAttribute("data-picker-tab") === activeTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  const body = root.querySelector<HTMLElement>("#picker-body");
  if (!body) return;
  body.scrollTop = 0;
  body.innerHTML =
    activeTab === "version" ? versionTabHtml() : activeTab === "book" ? bookTabHtml() : chapterTabHtml();
}

export async function openPicker(next: PickerHandlers): Promise<void> {
  handlers = next;
  activeTab = "version";
  pickerBookFile = state.selectedBookFile;
  removeDom();
  try {
    await Promise.all([ensureVersions(), ensureBooks()]);
  } catch {
    // Sin manifiesto/índice se muestra lo que haya en memoria.
  }
  if (handlers !== next) return;

  const root = document.createElement("div");
  root.id = "picker-layer";
  root.className = "picker-layer";
  root.innerHTML = `<div class="picker-scrim" data-picker-close="1"></div>
    <div class="picker-panel" role="dialog" aria-modal="true" aria-label="Selector de versión, libro y capítulo">
      <div class="picker-head">
        <div class="picker-head-text">
          <span class="picker-title">Ir a…</span>
          <span class="picker-current">${escapeHtml(currentSummary())}</span>
        </div>
        <button type="button" class="picker-close" data-picker-close="1" aria-label="Cerrar">${icon("close")}</button>
      </div>
      <div class="picker-tabs" role="tablist" aria-label="Orden de selección">
        <button type="button" role="tab" data-picker-tab="version">Versión</button>
        <button type="button" role="tab" data-picker-tab="book">Libro</button>
        <button type="button" role="tab" data-picker-tab="chapter">Capítulo</button>
      </div>
      <div class="picker-body dd-scroll" id="picker-body"></div>
    </div>`;
  document.body.appendChild(root);
  render();
  pushLayer("picker", "Selector");

  root.addEventListener("click", (e) => {
    const target = e.target as Element;
    if (target.closest("[data-picker-close]")) {
      closePicker();
      return;
    }
    const tabBtn = target.closest("[data-picker-tab]");
    if (tabBtn) {
      const tab = tabBtn.getAttribute("data-picker-tab");
      if (tab === "version" || tab === "book" || tab === "chapter") {
        activeTab = tab;
        render();
      }
      return;
    }
    const versionBtn = target.closest("[data-picker-version]");
    if (versionBtn) {
      const id = versionBtn.getAttribute("data-picker-version");
      const h = handlers;
      closePicker();
      if (id && h) h.onVersion(id);
      return;
    }
    const bookBtn = target.closest("[data-picker-book]");
    if (bookBtn) {
      const file = bookBtn.getAttribute("data-picker-book");
      const h = handlers;
      closePicker();
      if (file && h) h.onBook(file);
      return;
    }
    const chapterBtn = target.closest("[data-picker-chapter]");
    if (chapterBtn) {
      const chapter = parseInt(chapterBtn.getAttribute("data-picker-chapter") || "", 10);
      const h = handlers;
      closePicker();
      if (Number.isFinite(chapter) && h) h.onChapter(chapter);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") closePicker();
  };
  document.addEventListener("keydown", onKey);
  cleanupCurrent = () => document.removeEventListener("keydown", onKey);
}
