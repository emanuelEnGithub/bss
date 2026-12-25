import { hello } from "./core/hello.js";
import {
  loadRV1909Index,
  loadRV1909Book,
  type RVBookIndexEntry,
} from "./core/rv1909Loader.ts";
import { toolById, renderMenu, getNote, saveNote } from "./core/tools.js";

const CORPUS_TITLE = "Reina Valera 1909";

let books: RVBookIndexEntry[] = [];
let bookCache = new Map<string, Awaited<ReturnType<typeof loadRV1909Book>>>();
let selectedBookFile: string | null = null;
let selectedChapter: number | null = null;
let selectedSegmentId: string | null = null;

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function bookEntry(file: string): RVBookIndexEntry | undefined {
  return books.find((b) => b.file === file);
}

function prevChapterRef(
  file: string,
  chapter: number
): { file: string; chapter: number } | null {
  const idx = books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx > 0) return { file, chapter: book.chapters[chIdx - 1] };
  if (idx > 0) {
    const prevBook = books[idx - 1];
    const lastCh = prevBook.chapters[prevBook.chapters.length - 1];
    return { file: prevBook.file, chapter: lastCh };
  }
  return null;
}

function nextChapterRef(
  file: string,
  chapter: number
): { file: string; chapter: number } | null {
  const idx = books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx < book.chapters.length - 1)
    return { file, chapter: book.chapters[chIdx + 1] };
  if (idx < books.length - 1) {
    const nextBook = books[idx + 1];
    return { file: nextBook.file, chapter: nextBook.chapters[0] };
  }
  return null;
}

async function loadBook(file: string) {
  const cached = bookCache.get(file);
  if (cached) return cached;
  const book = await loadRV1909Book(file);
  bookCache.set(file, book);
  return book;
}

function renderLectura(
  bookName: string,
  chapterNumber: number,
  segments: { id: string; ref: string; text: string; number: number }[]
) {
  const container = document.getElementById("view-lectura");
  if (!container) return;

  const versesHtml = segments
    .slice()
    .sort((a, b) => a.number - b.number)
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

  const prev = prevChapterRef(selectedBookFile!, chapterNumber);
  const next = nextChapterRef(selectedBookFile!, chapterNumber);

  container.innerHTML = `
    <div class="card reading-card">
      <div class="reading-header">
        <div class="reading-title">
          <span class="reading-book">${escapeHtml(bookName)}</span>
          <span class="reading-chapter"> ${chapterNumber}</span>
        </div>
        <button class="action-pill" id="choose-book-btn" data-action="choose">Elegir</button>
      </div>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
      <div class="verses">${versesHtml}</div>
      <div class="chapter-nav">
        <button class="nav-btn nav-prev" ${prev ? "" : "disabled"} data-file="${prev?.file ?? ""}" data-chapter="${prev?.chapter ?? ""}">◀ Anterior</button>
        <button class="nav-btn nav-next" ${next ? "" : "disabled"} data-file="${next?.file ?? ""}" data-chapter="${next?.chapter ?? ""}">Siguiente ▶</button>
      </div>
    </div>
  `;

  attachVerseListeners(container);
  attachChooseListener(container);
  attachNavListeners(container);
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

function attachChooseListener(container: HTMLElement) {
  const btn = container.querySelector("#choose-book-btn");
  if (!btn) return;
  btn.removeEventListener("click", openChooser);
  btn.addEventListener("click", openChooser);
}

function attachNavListeners(container: HTMLElement) {
  container.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.removeEventListener("click", onNavClick);
    btn.addEventListener("click", onNavClick);
  });
}

async function onNavClick(e: Event) {
  const btn = (e.target as HTMLElement).closest(".nav-btn");
  if (!btn || btn.hasAttribute("disabled")) return;
  const file = btn.getAttribute("data-file")!;
  const chapter = parseInt(btn.getAttribute("data-chapter")!, 10);
  await goToChapter(file, chapter);
}

async function goToChapter(file: string, chapter: number) {
  const entry = bookEntry(file);
  if (!entry) return;
  selectedBookFile = file;
  selectedChapter = chapter;
  selectedSegmentId = null;

  const book = await loadBook(file);
  const ch = book.chapters.find((c) => c.number === chapter);
  if (!ch) return;
  renderLectura(book.bookName, chapter, ch.segments);
}

async function cargaLectura() {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `
    <div class="card reading-card">
      <div class="reading-header">
        <div class="reading-title"><span class="reading-book">Cargando índice...</span></div>
      </div>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
    </div>
  `;

  try {
    books = await loadRV1909Index();
    const genesis =
      books.find((b) => b.file === "01.content.json") || books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    await goToChapter(genesis.file, genesis.chapters[0]);
  } catch (err) {
    renderError(`No se pudo cargar el índice: ${escapeHtml(String(err.message || err))}`);
  }
}

function renderError(message: string) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `<div class="card"><p>${message}</p></div>`;
}

function toggleSegment(id: string) {
  if (selectedSegmentId === id) {
    selectedSegmentId = null;
  } else {
    selectedSegmentId = id;
  }
  const container = document.getElementById("view-lectura");
  if (!container || !selectedBookFile || selectedChapter === null) return;
  const entry = bookEntry(selectedBookFile);
  if (!entry) return;
  const book = bookCache.get(selectedBookFile);
  if (!book) return;
  const ch = book.chapters.find((c) => c.number === selectedChapter);
  if (!ch) return;
  renderVersesOnly(ch.segments);
}

function renderVersesOnly(segments: { id: string; number: number; text: string }[]) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  const versesDiv = container.querySelector(".verses");
  if (versesDiv) {
    versesDiv.innerHTML = segments
      .slice()
      .sort((a, b) => a.number - b.number)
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
  attachVerseListeners(container);
}

function openSheet(toolId: string, segmentId: string) {
  selectedSegmentId = segmentId;

  let ref = "";
  const currentFile = selectedBookFile;
  if (currentFile && selectedChapter !== null) {
    const book = bookCache.get(currentFile);
    if (book) {
      const ch = book.chapters.find((c) => c.number === selectedChapter);
      const seg = ch?.segments.find((s) => s.id === segmentId);
      ref = seg ? seg.ref : "";
    }
  }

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

/* ---------- Selector propio de libros y capítulos ---------- */

function openChooser() {
  const sheet = document.getElementById("bottom-sheet");
  const titleEl = document.getElementById("sheet-title");
  const bodyEl = document.getElementById("sheet-body");
  if (!sheet || !titleEl || !bodyEl) return;

  titleEl.textContent = "Elegir libro";
  bodyEl.innerHTML = chooserBooksHtml();
  sheet.classList.add("open");
  initChooserInteractions();
}

function chooserBooksHtml(): string {
  const list = books
    .map(
      (b) => `
      <button class="chooser-book-btn" data-file="${escapeHtml(b.file)}">
        <span class="chooser-book-name">${escapeHtml(b.bookName)}</span>
        <span class="chooser-book-chapters">${b.chapters.length} cap.</span>
      </button>
    `
    )
    .join("");
  return `<div class="chooser-view" id="chooser-books">
    <div class="chooser-header">
      <button class="sheet-close" data-action="close">✕</button>
      <h3>Libros</h3>
    </div>
    <div class="chooser-list">${list}</div>
  </div>`;
}

function chooserChaptersHtml(bookName: string, chapters: number[]): string {
  const grid = chapters
    .map(
      (n) => `
      <button class="chooser-chapter-btn" data-chapter="${n}">${n}</button>
    `
    )
    .join("");
  return `<div class="chooser-view" id="chooser-chapters">
    <div class="chooser-header">
      <button class="chooser-back" data-action="back">◀</button>
      <button class="sheet-close" data-action="close">✕</button>
      <h3>${escapeHtml(bookName)}</h3>
    </div>
    <div class="chooser-grid">${grid}</div>
  </div>`;
}

function initChooserInteractions() {
  const body = document.getElementById("sheet-body");
  body.removeEventListener("click", onChooserClick);
  body.addEventListener("click", onChooserClick);
}

async function onChooserClick(e: Event) {
  const target = (e.target as Element).closest("button");
  if (!target) return;

  const action = target.getAttribute("data-action");
  if (action === "close") {
    closeSheet();
    return;
  }
  if (action === "back") {
    showBooksView();
    return;
  }

  const file = target.getAttribute("data-file");
  if (file) {
    showChaptersView(file);
    return;
  }

  const chapter = target.getAttribute("data-chapter");
  if (chapter !== null) {
    const chaptersView = target.closest("#chooser-chapters");
    const backBtn = chaptersView?.querySelector(".chooser-back");
    const fileAttr = backBtn?.getAttribute("data-file") || selectedBookFile || "";
    closeSheet();
    await goToChapter(fileAttr, parseInt(chapter, 10));
    return;
  }
}

function showBooksView() {
  const body = document.getElementById("sheet-body");
  if (!body) return;
  const titleEl = document.getElementById("sheet-title");
  if (titleEl) titleEl.textContent = "Elegir libro";
  body.innerHTML = chooserBooksHtml();
  initChooserInteractions();
}

function showChaptersView(file: string) {
  const book = books.find((b) => b.file === file);
  if (!book) return;
  const body = document.getElementById("sheet-body");
  if (!body) return;
  const titleEl = document.getElementById("sheet-title");
  if (titleEl) titleEl.textContent = book.bookName;
  body.innerHTML = chooserChaptersHtml(book.bookName, book.chapters);
  const backBtn = body.querySelector(".chooser-back");
  if (backBtn) backBtn.setAttribute("data-file", file);
  initChooserInteractions();
}

/* ---------- Router global ---------- */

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
