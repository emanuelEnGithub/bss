import { hello } from "./core/hello.js";
import {
  loadRV1909Index,
  loadRV1909Book,
  loadRV1909Corpus,
} from "./core/rv1909Loader.ts";
import { Corpus, Document, Segment } from "./core/types.ts";
import { toolById, renderMenu, getNote, saveNote } from "./core/tools.ts";

const CORPUS_TITLE = "Reina Valera 1909";

let books: { file: string; bookName: string }[] = [];
let selectedBookFile: string | null = null;
let currentSegments: Segment[] = [];
let selectedSegmentId: string | null = null;

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function bookOptionsHtml(): string {
  return books
    .map(
      (b) =>
        `<option value="${escapeHtml(b.file)}" ${
          b.file === selectedBookFile ? "selected" : ""
        }>${escapeHtml(b.bookName)}</option>`
    )
    .join("");
}

function versesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.order - b.order)
    .map(
      (s) => `
      <div class="verse ${s.id === selectedSegmentId ? "selected" : ""}" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
        ${
          s.id === selectedSegmentId
            ? `
        <div class="verse-actions">
          <button class="action-pill" data-tool="comentarios" data-segment-id="${s.id}">Comentarios</button>
          <button class="action-pill" data-tool="interlineal" data-segment-id="${s.id}">Interlineal</button>
          <button class="action-pill action-plus" data-tool="menu" data-segment-id="${s.id}">+</button>
        </div>
        `
            : ""
        }
      </div>
    `
    )
    .join("");
}

function renderCard(bookName: string, segments: Segment[]) {
  const container = document.getElementById("view-lectura");
  if (!container) return;

  container.innerHTML = `
    <div class="card">
      <h2>${escapeHtml(bookName)}</h2>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
      <select id="book-select">${bookOptionsHtml()}</select>
      <div class="verses">${versesHtml(segments)}</div>
    </div>
  `;

  attachVerseListeners(container);
  attachBookSelectListener(container);
}

function renderVersesOnly(segments: Segment[]) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  const versesDiv = container.querySelector(".verses");
  if (versesDiv) versesDiv.innerHTML = versesHtml(segments);
  attachVerseListeners(container);
}

function attachBookSelectListener(container: HTMLElement) {
  const select = container.querySelector("#book-select");
  if (!select) return;
  select.removeEventListener("change", onBookChange);
  select.addEventListener("change", onBookChange);
}

async function onBookChange(e: Event) {
  const target = e.target as HTMLSelectElement;
  const file = target.value;
  if (!file || file === selectedBookFile) return;
  selectedBookFile = file;
  selectedSegmentId = null;
  currentSegments = [];

  const container = document.getElementById("view-lectura");
  if (!container) return;
  const entry = books.find((b) => b.file === file);
  container.innerHTML = `
    <div class="card">
      <h2>${escapeHtml(entry ? entry.bookName : file)}</h2>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
      <select id="book-select">${bookOptionsHtml()}</select>
      <div class="card"><p>Cargando...</p></div>
    </div>
  `;
  attachBookSelectListener(container);

  try {
    const doc: Document = await loadRV1909Book(file);
    currentSegments = doc.segments;
    renderCard(doc.title, doc.segments);
  } catch (err) {
    renderError(`No se pudo cargar el libro: ${escapeHtml(String(err.message || err))}`);
  }
}

function renderError(message: string) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `<div class="card"><p>${message}</p></div>`;
}

async function cargaLectura() {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `
    <div class="card">
      <h2>Cargando índice...</h2>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
    </div>
  `;

  try {
    books = await loadRV1909Index();
    const genesis =
      books.find((b) => b.file === "01.content.json") || books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    selectedBookFile = genesis.file;
    selectedSegmentId = null;
    currentSegments = [];

    const doc: Document = await loadRV1909Book(genesis.file);
    currentSegments = doc.segments;
    renderCard(doc.title, doc.segments);
  } catch (err) {
    renderError(`No se pudo cargar el índice: ${escapeHtml(String(err.message || err))}`);
  }
}

function attachVerseListeners(container: HTMLElement) {
  container.querySelectorAll(".verse").forEach((el) => {
    el.addEventListener("click", (e) => {
      if ((e.target as Element).closest("[data-tool]")) return;
      const id = el.getAttribute("data-segment-id");
      toggleSegment(id);
    });
  });

  container.querySelectorAll(".verse-actions [data-tool]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const toolId = btn.getAttribute("data-tool");
      const segmentId = btn.getAttribute("data-segment-id");
      if (!toolId || !segmentId) return;
      openSheet(toolId, segmentId);
    });
  });
}

function toggleSegment(id: string) {
  if (selectedSegmentId === id) {
    selectedSegmentId = null;
  } else {
    selectedSegmentId = id;
  }
  renderVersesOnly(currentSegments);
}

function openSheet(toolId: string, segmentId: string) {
  selectedSegmentId = segmentId;

  const seg = currentSegments.find((s) => s.id === segmentId);
  const ref = seg ? seg.ref : "";

  const titleEl = document.getElementById("sheet-title");
  const bodyEl = document.getElementById("sheet-body");
  const sheet = document.getElementById("bottom-sheet");

  if (toolId === "menu") {
    titleEl.textContent = `Herramientas — ${ref}`;
    bodyEl.innerHTML = renderMenu(segmentId);
  } else {
    const tool = toolById(toolId);
    if (!tool) return;
    titleEl.textContent = `${tool.label} — ${ref}`;
    bodyEl.innerHTML = tool.render(segmentId);
  }

  sheet.classList.add("open");
  initSheetInteractions();
}

function closeSheet() {
  document.getElementById("bottom-sheet").classList.remove("open");
  // selectedSegmentId se mantiene: el versículo sigue resaltado hasta que el usuario toque de nuevo o otro.
}

function initSheetInteractions() {
  const body = document.getElementById("sheet-body");
  body.removeEventListener("click", onSheetClick);
  body.removeEventListener("input", onSheetInput);
  body.addEventListener("click", onSheetClick);
  body.addEventListener("input", onSheetInput);
}

function onSheetClick(e: Event) {
  const close = (e.target as Element).closest("[data-action='close']");
  if (close) {
    closeSheet();
    return;
  }

  const btn = (e.target as Element).closest("[data-tool]");
  if (!btn) return;

  const toolId: string | null = btn.getAttribute("data-tool");
  const segmentId: string | null =
    btn.getAttribute("data-segment-id") || selectedSegmentId;
  if (!toolId || !segmentId) return;
  openSheet(toolId, segmentId);
}

function onSheetInput(e: Event) {
  const ta = (e.target as Element).closest("textarea[data-segment-id]");
  if (!ta) return;
  const segmentId = ta.getAttribute("data-segment-id");
  if (!segmentId) return;
  saveNote(segmentId, ta.value);
}

function initRouter() {
  const tabs = document.querySelectorAll<HTMLElement>('[data-tab]');
  const views = document.querySelectorAll<HTMLElement>('.view');
  let lecturaCargada = false;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab")!;

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      targetView?.classList.add("active");

      if (target === "lectura" && !lecturaCargada) {
        cargaLectura();
        lecturaCargada = true;
      }

      if (target !== "lectura") {
        closeSheet();
        selectedSegmentId = null;
        selectedBookFile = null;
        currentSegments = [];
      }
    });
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn") as HTMLButtonElement | null;
  const out = document.getElementById("hello-out") as HTMLParagraphElement | null;

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
