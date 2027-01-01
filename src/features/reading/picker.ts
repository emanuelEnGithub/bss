/**
 * Selector central de Lectura: panel modal con pestañas Versión → Libro → Capítulo.
 * La selección vive en un borrador interno: la versión, el libro y el capítulo del
 * lector no cambian hasta que el usuario confirma el capítulo. Cerrar o cancelar
 * no navega ni recarga el contenido.
 * Se apila en el historial: atrás, Escape o tap fuera lo cierran.
 */
import { icon } from "../../ui/icons.ts";
import { closeLayerFromUi, isReplayingBack, pushLayer, registerLayerCloser } from "../../app/history.ts";
import { state } from "../../app/state.ts";
import { ensureBooks, ensureVersions, bookEntry, complexityLabel, escapeHtml, versionInfo } from "../../app/data.ts";

export interface PickerSelection {
  versionId: string;
  bookFile: string;
  chapter: number;
}

export interface PickerInitial {
  versionId: string;
  bookFile: string | null;
  chapter: number | null;
}

export interface PickerHandlers {
  /** Selección actual del panel que se está editando (por defecto, la lectura global). */
  initial?: PickerInitial;
  onConfirm: (selection: PickerSelection) => void;
}

type PickerTab = "version" | "book" | "chapter";

let handlers: PickerHandlers | null = null;
let activeTab: PickerTab = "version";
let draftVersionId = "";
let draftBookFile: string | null = null;
let draftChapter: number | null = null;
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

function selectedBook() {
  return draftBookFile ? bookEntry(draftBookFile) : undefined;
}

function validDraftChapter(): number | null {
  const book = selectedBook();
  if (!book || draftChapter === null) return null;
  return book.chapters.includes(draftChapter) ? draftChapter : null;
}

function draftSelectionLabel(): string {
  const version = versionInfo(draftVersionId)?.shortName || versionInfo()?.shortName || "RV1909";
  const book = selectedBook();
  if (!book) return `${version} · Elige un libro`;
  const chapter = validDraftChapter();
  return chapter !== null ? `${version} · ${book.bookName} ${chapter}` : `${version} · ${book.bookName} · elige capítulo`;
}

function currentSummary(initial?: PickerInitial): string {
  const versionId = initial ? initial.versionId : state.currentVersionId;
  const bookFile = initial ? initial.bookFile : state.selectedBookFile;
  const chapterNum = initial ? initial.chapter : state.selectedChapter;
  const version = versionInfo(versionId)?.name || "Reina Valera 1909";
  const book = bookFile ? bookEntry(bookFile)?.bookName || "" : "";
  const chapter = chapterNum !== null ? ` ${chapterNum}` : "";
  return book ? `${version} · ${book}${chapter}` : version;
}

function versionTabHtml(): string {
  const rows = state.versions
    .map((v) => {
      const active = v.id === draftVersionId;
      return `<button type="button" role="option" aria-selected="${active}" class="dd-row dd-version${
        active ? " is-current" : ""
      }" data-picker-version="${escapeHtml(v.id)}">
        <span class="dd-row-label">${escapeHtml(v.name)}</span>
        <span class="dd-row-note">${escapeHtml(complexityLabel(v.complexity))} · ${v.year}</span>
        <span class="dd-check">${active ? icon("check", { label: "Versión seleccionada" }) : ""}</span>
      </button>`;
    })
    .join("");
  return `<div class="dd-list" role="listbox" aria-label="Versiones">${rows}</div>`;
}

function bookTabHtml(): string {
  const rows = state.books
    .map((b) => {
      const active = b.file === draftBookFile;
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
  const book = selectedBook();
  if (!book) return `<p class="picker-empty">Elige un libro para ver sus capítulos.</p>`;
  const chapters = book.chapters;
  const cells = chapters
    .map((n) => {
      const active = n === draftChapter;
      return `<button type="button" role="option" aria-selected="${active}" class="dd-cell${
        active ? " is-current" : ""
      }" data-picker-chapter="${n}">${n}</button>`;
    })
    .join("");
  return `<div class="picker-chapter-book">${escapeHtml(book.bookName)} <span class="picker-chapter-count">· ${chapters.length} ${
    chapters.length === 1 ? "capítulo" : "capítulos"
  }</span></div>
    <div class="picker-grid" role="listbox" aria-label="Capítulos de ${escapeHtml(book.bookName)}">${cells}</div>`;
}

function updateFooter(root: HTMLElement): void {
  const summary = root.querySelector<HTMLElement>("#picker-selection");
  if (summary) summary.textContent = draftSelectionLabel();
  const confirm = root.querySelector<HTMLButtonElement>("[data-picker-confirm]");
  if (!confirm) return;
  const book = selectedBook();
  const chapter = validDraftChapter();
  confirm.disabled = !book || chapter === null;
  confirm.setAttribute(
    "aria-label",
    book && chapter !== null ? `Confirmar ${book.bookName} ${chapter}` : "Confirmar capítulo"
  );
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
  updateFooter(root);
}

function refreshVersionSelection(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-picker-version]").forEach((btn) => {
    const active = btn.getAttribute("data-picker-version") === draftVersionId;
    btn.classList.toggle("is-current", active);
    btn.setAttribute("aria-selected", String(active));
    const check = btn.querySelector<HTMLElement>(".dd-check");
    if (check) check.innerHTML = active ? icon("check", { label: "Versión seleccionada" }) : "";
  });
}

function refreshChapterSelection(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>("[data-picker-chapter]").forEach((btn) => {
    const active = parseInt(btn.getAttribute("data-picker-chapter") || "", 10) === draftChapter;
    btn.classList.toggle("is-current", active);
    btn.setAttribute("aria-selected", String(active));
  });
}

export async function openPicker(next: PickerHandlers): Promise<void> {
  handlers = next;
  activeTab = "version";
  const initial = next.initial;
  const initialVersion = initial?.versionId || state.currentVersionId;
  draftVersionId = initialVersion;
  draftBookFile = initial ? initial.bookFile : state.selectedBookFile;
  draftChapter = initial ? initial.chapter : state.selectedChapter;
  removeDom();
  try {
    await Promise.all([ensureVersions(), ensureBooks()]);
  } catch {
    // Sin manifiesto/índice se muestra lo que haya en memoria.
  }
  if (handlers !== next) return;

  if (draftBookFile && !bookEntry(draftBookFile)) {
    draftBookFile = null;
    draftChapter = null;
  }
  if (draftChapter !== null && validDraftChapter() === null) draftChapter = null;
  if (!draftVersionId) draftVersionId = initialVersion;

  const root = document.createElement("div");
  root.id = "picker-layer";
  root.className = "picker-layer";
  root.innerHTML = `<div class="picker-scrim" data-picker-close="1"></div>
    <div class="picker-panel" role="dialog" aria-modal="true" aria-label="Selector de versión, libro y capítulo">
      <div class="picker-head">
        <div class="picker-head-text">
          <span class="picker-title">Ir a…</span>
          <span class="picker-current">${escapeHtml(currentSummary(initial))}</span>
        </div>
        <button type="button" class="picker-close" data-picker-close="1" aria-label="Cerrar">${icon("close")}</button>
      </div>
      <div class="picker-tabs" role="tablist" aria-label="Orden de selección">
        <button type="button" role="tab" data-picker-tab="version">Versión</button>
        <button type="button" role="tab" data-picker-tab="book">Libro</button>
        <button type="button" role="tab" data-picker-tab="chapter">Capítulo</button>
      </div>
      <div class="picker-body dd-scroll" id="picker-body"></div>
      <div class="picker-foot">
        <span class="picker-selection" id="picker-selection"></span>
        <div class="picker-foot-actions">
          <button type="button" class="m3-btn btn-tonal picker-cancel" data-picker-close="1">Cancelar</button>
          <button type="button" class="m3-btn btn-filled picker-confirm" data-picker-confirm="1">Confirmar</button>
        </div>
      </div>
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
        if (tab !== activeTab) {
          activeTab = tab;
          render();
        }
      }
      return;
    }
    const versionBtn = target.closest("[data-picker-version]");
    if (versionBtn) {
      const id = versionBtn.getAttribute("data-picker-version");
      if (id && id !== draftVersionId) {
        draftVersionId = id;
        refreshVersionSelection(root);
        updateFooter(root);
      }
      return;
    }
    const bookBtn = target.closest("[data-picker-book]");
    if (bookBtn) {
      const file = bookBtn.getAttribute("data-picker-book");
      const book = file ? bookEntry(file) : undefined;
      if (!book) return;
      if (draftBookFile !== book.file) {
        draftBookFile = book.file;
        draftChapter = null;
      }
      activeTab = "chapter";
      render();
      return;
    }
    const chapterBtn = target.closest("[data-picker-chapter]");
    if (chapterBtn) {
      const chapter = parseInt(chapterBtn.getAttribute("data-picker-chapter") || "", 10);
      const book = selectedBook();
      if (!book || !Number.isFinite(chapter) || !book.chapters.includes(chapter)) return;
      if (draftChapter !== chapter) {
        draftChapter = chapter;
        refreshChapterSelection(root);
        updateFooter(root);
      }
      return;
    }
    const confirmBtn = target.closest("[data-picker-confirm]");
    if (confirmBtn) {
      const book = selectedBook();
      const chapter = validDraftChapter();
      if (!book || chapter === null) return;
      const h = handlers;
      const selection: PickerSelection = { versionId: draftVersionId, bookFile: book.file, chapter };
      closePicker();
      if (h) h.onConfirm(selection);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") closePicker();
  };
  document.addEventListener("keydown", onKey);
  cleanupCurrent = () => document.removeEventListener("keydown", onKey);
}
