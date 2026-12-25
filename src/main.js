import { hello } from "./core/hello.js";
import {
  loadRV1909Index,
  loadRV1909Chapter,
} from "./core/rv1909Loader.js";
import { toolById, renderMenu, getNote, saveNote } from "./core/tools.js";

const CORPUS_TITLE = "Reina Valera 1909";
const LOAD_TIMEOUT_MS = 10000;

let books = [];
let chapterCache = new Map(); // key: "01_1" → Segment[]
let selectedBookFile = null;
let selectedChapter = null;
let selectedSegmentId = null;

function escapeHtml(str) {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function bookEntry(file) {
  return books.find((b) => b.file === file);
}

function prevChapterRef(file, chapter) {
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

function nextChapterRef(file, chapter) {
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

async function loadChapter(bookFile, chapter) {
  const key = `${bookFile}_${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const segments = await loadRV1909Chapter(bookFile, chapter);
  chapterCache.set(key, segments);
  return segments;
}

function buildVersesHtml(segments) {
  return segments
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
          <button class="action-pill" data-action="tool" data-tool="comentarios" data-segment-id="${s.id}">Comentarios</button>
          <button class="action-pill" data-action="tool" data-tool="interlineal" data-segment-id="${s.id}">Interlineal</button>
          <button class="action-pill action-plus" data-action="tool" data-tool="menu" data-segment-id="${s.id}">+</button>
        </div>
        `
            : ""
        }
      </div>
    `
    )
    .join("");
}

function renderLectura(bookName, chapterNumber, segments) {
  const container = document.getElementById("view-lectura");
  if (!container) return;

  const prev = prevChapterRef(selectedBookFile, chapterNumber);
  const next = nextChapterRef(selectedBookFile, chapterNumber);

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
      <div class="verses" id="verses-container">${buildVersesHtml(segments)}</div>
      <div class="chapter-nav">
        <button class="nav-btn nav-prev" ${prev ? "" : "disabled"} data-file="${prev ? prev.file : ""}" data-chapter="${prev ? prev.chapter : ""}">◀ Anterior</button>
        <button class="nav-btn nav-index" data-action="choose">Índice</button>
        <button class="nav-btn nav-next" ${next ? "" : "disabled"} data-file="${next ? next.file : ""}" data-chapter="${next ? next.chapter : ""}">Siguiente ▶</button>
      </div>
    </div>
  `;
}

function attachDelegateListeners() {
  const container = document.getElementById("verses-container");
  if (!container) return;

  // Un solo listener de click con delegación
  container.removeEventListener("click", onReadingClick);
  container.addEventListener("click", onReadingClick);
}

function onReadingClick(e) {
  const toolBtn = e.target.closest("[data-action='tool']");
  if (toolBtn) {
    e.stopPropagation();
    const toolId = toolBtn.getAttribute("data-tool");
    const segmentId = toolBtn.getAttribute("data-segment-id");
    if (toolId && segmentId) {
      openSheet(toolId, segmentId);
    }
    return;
  }

  const verseEl = e.target.closest("[data-segment-id]");
  if (!verseEl) return;
  const id = verseEl.getAttribute("data-segment-id");
  toggleSegment(id);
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
    books = await withTimeout(loadRV1909Index(), LOAD_TIMEOUT_MS);
    const genesis = books.find((b) => b.file === "01") || books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    selectedBookFile = genesis.file;
    selectedChapter = genesis.chapters[0];
    selectedSegmentId = null;
    await goToChapter(genesis.file, genesis.chapters[0]);
  } catch (err) {
    console.error(err);
    renderError(`No se pudo cargar el índice: ${escapeHtml(String(err.message || err))}`);
  }
}

async function goToChapter(file, chapter) {
  const entry = bookEntry(file);
  if (!entry) return;
  selectedBookFile = file;
  selectedChapter = chapter;
  selectedSegmentId = null;

  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `
    <div class="card reading-card">
      <div class="reading-header">
        <div class="reading-title">
          <span class="reading-book">${escapeHtml(entry.bookName)}</span>
          <span class="reading-chapter"> ${chapter}</span>
        </div>
        <button class="action-pill" id="choose-book-btn" data-action="choose">Elegir</button>
      </div>
      <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
      <div class="verses" id="verses-container">
        <div style="padding:16px;color:var(--text-muted)">Cargando capítulo...</div>
      </div>
      <div class="chapter-nav">
        <button class="nav-btn nav-prev" disabled>◀ Anterior</button>
        <button class="nav-btn nav-index" data-action="choose">Índice</button>
        <button class="nav-btn nav-next" disabled>Siguiente ▶</button>
      </div>
    </div>
  `;

  try {
    const segments = await withTimeout(loadChapter(file, chapter), LOAD_TIMEOUT_MS);
    const book = entry;
    const prev = prevChapterRef(file, chapter);
    const next = nextChapterRef(file, chapter);
    container.innerHTML = `
      <div class="card reading-card">
        <div class="reading-header">
          <div class="reading-title">
            <span class="reading-book">${escapeHtml(book.bookName)}</span>
            <span class="reading-chapter"> ${chapter}</span>
          </div>
          <button class="action-pill" id="choose-book-btn" data-action="choose">Elegir</button>
        </div>
        <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
        <div class="verses" id="verses-container">${buildVersesHtml(segments)}</div>
        <div class="chapter-nav">
          <button class="nav-btn nav-prev" ${prev ? "" : "disabled"} data-file="${prev ? prev.file : ""}" data-chapter="${prev ? prev.chapter : ""}">◀ Anterior</button>
          <button class="nav-btn nav-index" data-action="choose">Índice</button>
          <button class="nav-btn nav-next" ${next ? "" : "disabled"} data-file="${next ? next.file : ""}" data-chapter="${next ? next.chapter : ""}">Siguiente ▶</button>
        </div>
      </div>
    `;
    attachDelegateListeners();
    attachNavListeners(container);
    attachChooseListener(container);
    // Scroll al inicio
    container.scrollTop = 0;
  } catch (err) {
    console.error(err);
    container.innerHTML = `
      <div class="card reading-card">
        <div class="reading-header">
          <div class="reading-title"><span class="reading-book">${escapeHtml(entry.bookName)}</span></div>
        </div>
        <p class="subtitle">${escapeHtml(CORPUS_TITLE)}</p>
        <div style="padding:16px;color:var(--text-muted)">Error cargando capítulo: ${escapeHtml(String(err.message || err))}</div>
        <button class="hello-btn" style="margin-top:12px" onclick="location.reload()">Reintentar</button>
      </div>
    `;
  }
}

function attachNavListeners(container) {
  container.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.removeEventListener("click", onNavClick);
    btn.addEventListener("click", onNavClick);
  });
}

async function onNavClick(e) {
  const btn = e.target.closest(".nav-btn");
  if (!btn || btn.hasAttribute("disabled")) return;
  const action = btn.getAttribute("data-action");
  if (action === "choose") {
    openChooser();
    return;
  }
  const file = btn.getAttribute("data-file");
  const chapter = parseInt(btn.getAttribute("data-chapter"), 10);
  await goToChapter(file, chapter);
}

function attachChooseListener(container) {
  const btn = container.querySelector("#choose-book-btn");
  if (!btn) return;
  btn.removeEventListener("click", openChooser);
  btn.addEventListener("click", openChooser);
}

function renderError(message) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = `<div class="card"><p>${message}</p></div>`;
}

function toggleSegment(id) {
  if (selectedSegmentId === id) {
    selectedSegmentId = null;
  } else {
    selectedSegmentId = id;
  }
  const container = document.getElementById("view-lectura");
  if (!container || !selectedBookFile || selectedChapter === null) return;
  const versesDiv = container.querySelector("#verses-container");
  if (!versesDiv) return;
  const key = `${selectedBookFile}_${selectedChapter}`;
  const segments = chapterCache.get(key);
  if (!segments) return;
  versesDiv.innerHTML = buildVersesHtml(segments);
  attachDelegateListeners();
}

function openSheet(toolId, segmentId) {
  selectedSegmentId = segmentId;

  let ref = "";
  const key = `${selectedBookFile}_${selectedChapter}`;
  const segments = chapterCache.get(key);
  if (segments && selectedChapter !== null) {
    const seg = segments.find((s) => s.id === segmentId);
    ref = seg ? seg.ref : "";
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

function onSheetClick(e) {
  const close = e.target.closest("[data-action='close']");
  if (close) {
    closeSheet();
    return;
  }

  const btn = e.target.closest("[data-tool]");
  if (!btn) return;

  const toolId = btn.getAttribute("data-tool");
  const segmentId = btn.getAttribute("data-segment-id") || selectedSegmentId;
  openSheet(toolId, segmentId);
}

function onSheetInput(e) {
  const ta = e.target.closest("textarea[data-segment-id]");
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

function chooserBooksHtml() {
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

function chooserChaptersHtml(bookName, chapters) {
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

async function onChooserClick(e) {
  const target = e.target.closest("button");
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
    const backBtn = chaptersView ? chaptersView.querySelector(".chooser-back") : null;
    const fileAttr = backBtn ? backBtn.getAttribute("data-file") : (selectedBookFile || "");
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

function showChaptersView(file) {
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

/* ---------- Utilidad ---------- */

function withTimeout(promise, ms) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("Tiempo de espera agotado")), ms);
  });
  return Promise.race([promise, timeout]).then((result) => {
    clearTimeout(timeoutId);
    return result;
  });
}

/* ---------- Router global ---------- */

function initRouter() {
  const tabs = document.querySelectorAll('[data-tab]');
  const views = document.querySelectorAll('.view');
  let lecturaCargada = false;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab");

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      if (targetView) targetView.classList.add("active");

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
  const btn = document.getElementById("hello-btn");
  const out = document.getElementById("hello-out");

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
