import { hello } from "./core/hello.js";
import {
  loadRV1909Index,
  loadRV1909Chapter,
} from "./core/rv1909Loader.ts";
import { toolById, renderMenu, getNote, saveNote } from "./core/tools.ts";
import { searchLexical, normalizeQuery } from "./core/search/lexical.ts";

const CORPUS_TITLE = "Reina Valera 1909";
const LOAD_TIMEOUT_MS = 10000;

let books: { file: string; bookName: string; chapters: number[] }[] = [];
let chapterCache = new Map<string, { id: string; ref: string; text: string; number: number }[]>();
let selectedBookFile: string | null = null;
let selectedChapter: number | null = null;
let selectedSegmentId: string | null = null;

// Estado del buscador (conservado durante la sesión)
let searchQuery: string = "";
let searchResults: { id: string; ref: string; number: number; chapter: number; text: string; bookFile: string }[] = [];
let searchVisibleCount: number = 50;
let searchAbortController: AbortController | null = null;
let lecturaCargada = false;
let booksPromise: Promise<typeof books> | null = null;

async function ensureBooks(): Promise<typeof books> {
  if (books.length > 0) return books;
  if (!booksPromise) {
    booksPromise = withTimeout(loadRV1909Index(), LOAD_TIMEOUT_MS)
      .then((loaded: typeof books) => {
        books = loaded;
        return loaded;
      })
      .catch((err) => {
        booksPromise = null;
        throw err;
      });
  }
  return booksPromise;
}

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function bookEntry(file: string): { file: string; bookName: string; chapters: number[] } | undefined {
  return books.find((b) => b.file === file);
}

function prevChapterRef(file: string, chapter: number): { file: string; chapter: number } | null {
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

function nextChapterRef(file: string, chapter: number): { file: string; chapter: number } | null {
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

async function loadChapter(bookFile: string, chapter: number) {
  const key = `${bookFile}_${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const segments = await loadRV1909Chapter(bookFile, chapter);
  chapterCache.set(key, segments);
  return segments;
}

function buildVersesHtml(segments: { id: string; ref: string; text: string; number: number }[]): string {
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

function renderLectura(bookName: string, chapterNumber: number, segments: { id: string; ref: string; text: string; number: number }[]) {
  const container = document.getElementById("view-lectura");
  if (!container) return;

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
      <div class="verses" id="verses-container">${buildVersesHtml(segments)}</div>
      <div class="chapter-nav">
        <button class="nav-btn nav-prev" ${prev ? "" : "disabled"} data-file="${prev ? prev.file : ""}" data-chapter="${prev ? prev.chapter : ""}">◀ Anterior</button>
        <button class="nav-btn nav-index" data-action="choose">Índice</button>
        <button class="nav-btn nav-next" ${next ? "" : "disabled"} data-file="${next ? next.file : ""}" data-chapter="${next ? next.chapter : ""}">Siguiente ▶</button>
      </div>
    </div>
  `;

  attachDelegateListeners(container);
  attachNavListeners(container);
  attachChooseListener(container);
}

function attachDelegateListeners(container: HTMLElement) {
  const versesDiv = container.querySelector("#verses-container");
  if (!versesDiv) return;
  versesDiv.removeEventListener("click", onReadingClick);
  versesDiv.addEventListener("click", onReadingClick);
}

function onReadingClick(e: Event) {
  const toolBtn = (e.target as Element).closest("[data-action='tool']");
  if (toolBtn) {
    e.stopPropagation();
    const toolId = toolBtn.getAttribute("data-tool");
    const segmentId = toolBtn.getAttribute("data-segment-id");
    if (toolId && segmentId) {
      openSheet(toolId, segmentId);
    }
    return;
  }

  const verseEl = (e.target as Element).closest("[data-segment-id]");
  if (!verseEl) return;
  const id = verseEl.getAttribute("data-segment-id");
  if (!id) return;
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
    await ensureBooks();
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

async function goToChapter(file: string, chapter: number, targetSegmentId: string | null = null) {
  const entry = bookEntry(file);
  if (!entry) return;
  selectedBookFile = file;
  selectedChapter = chapter;
  selectedSegmentId = targetSegmentId;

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
    attachDelegateListeners(container);
    attachNavListeners(container);
    attachChooseListener(container);
    container.scrollTop = 0;
    if (targetSegmentId) {
      requestAnimationFrame(() => {
        const verseEl = container.querySelector(`[data-segment-id="${targetSegmentId}"]`);
        verseEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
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

function attachNavListeners(container: HTMLElement) {
  container.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.removeEventListener("click", onNavClick);
    btn.addEventListener("click", onNavClick);
  });
}

async function onNavClick(e: Event) {
  const btn = (e.target as HTMLElement).closest(".nav-btn");
  if (!btn || btn.hasAttribute("disabled")) return;
  const action = btn.getAttribute("data-action");
  if (action === "choose") {
    openChooser();
    return;
  }
  const file = btn.getAttribute("data-file")!;
  const chapter = parseInt(btn.getAttribute("data-chapter")!, 10);
  await goToChapter(file, chapter);
}

function attachChooseListener(container: HTMLElement) {
  const btn = container.querySelector("#choose-book-btn");
  if (!btn) return;
  btn.removeEventListener("click", openChooser);
  btn.addEventListener("click", openChooser);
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
  const versesDiv = container.querySelector("#verses-container");
  if (!versesDiv) return;
  const key = `${selectedBookFile}_${selectedChapter}`;
  const segments = chapterCache.get(key);
  if (!segments) return;
  versesDiv.innerHTML = buildVersesHtml(segments);
  attachDelegateListeners(container);
}

function openSheet(toolId: string, segmentId: string) {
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

function withTimeout(promise: Promise<any>, ms: number): Promise<any> {
  let timeoutId: any;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("Tiempo de espera agotado")), ms);
  });
  return Promise.race([promise, timeout]).then((result: any) => {
    clearTimeout(timeoutId);
    return result;
  });
}

function highlightMatch(text: string, query: string): string {
  const q = normalizeQuery(query);
  if (!q) return escapeHtml(text);
  const normText = normalizeQuery(text);
  const idx = normText.indexOf(q);
  if (idx < 0) return escapeHtml(text);

  // Mapear índices del texto normalizado al texto original (los diacríticos se eliminan).
  const map: number[] = [];
  let norm = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = ch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    // colapsar espacios
    if (/\s/.test(n)) {
      if (norm.length > 0 && norm[norm.length - 1] !== " ") {
        norm += " ";
        map.push(i);
      }
      // skip extra spaces
      continue;
    }
    for (let k = 0; k < n.length; k++) {
      norm += n[k];
      map.push(i);
    }
  }
  // trim leading
  // (norm ya sin trim extra; indexOf sobre normText que está trimmeado/colapsado coincide con norm sin trim inicial si no hay espacios iniciales; texto limpio no tiene espacios iniciales)
  const startOrig = map[idx];
  const endOrig = map[idx + q.length - 1];
  const before = text.slice(0, startOrig);
  const match = text.slice(startOrig, endOrig + 1);
  const after = text.slice(endOrig + 1);
  return escapeHtml(before) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(after);
}

function renderSearchResults() {
  const resultsEl = document.getElementById("search-results");
  if (!resultsEl) return;

  const qn = normalizeQuery(searchQuery);
  if (qn.length < 2 || searchResults.length === 0) {
    resultsEl.innerHTML = "";
    return;
  }

  const shown = searchResults.slice(0, searchVisibleCount);
  let html = shown
    .map(
      (r) => `
    <div class="card search-result" data-id="${r.id}" data-file="${r.bookFile}" data-chapter="${r.chapter}" data-segment="${r.id}">
      <div class="search-ref">${escapeHtml(r.ref)}</div>
      <div class="search-text">${highlightMatch(r.text, searchQuery)}</div>
    </div>
  `
    )
    .join("");

  if (searchVisibleCount < searchResults.length) {
    html += `<button id="search-more" class="action-pill" style="align-self:flex-start;margin-top:8px;">Ver más</button>`;
  }

  resultsEl.innerHTML = html;

  resultsEl.querySelectorAll(".search-result").forEach((el) => {
    el.addEventListener("click", () => {
      const file = (el as HTMLElement).getAttribute("data-file")!;
      const chapter = parseInt((el as HTMLElement).getAttribute("data-chapter")!, 10);
      const segId = (el as HTMLElement).getAttribute("data-segment")!;
      void navigateToVerse(file, chapter, segId);
    });
  });

  const moreBtn = document.getElementById("search-more");
  moreBtn?.addEventListener("click", () => {
    searchVisibleCount += 50;
    renderSearchResults();
  });
}

async function navigateToVerse(file: string, chapter: number, segId: string) {
  lecturaCargada = true;
  const lecturaTab = document.querySelector<HTMLElement>('[data-tab="lectura"]');
  lecturaTab?.click();
  const container = document.getElementById("view-lectura");
  if (container) {
    container.innerHTML = `<div class="card"><p class="subtitle" style="text-align:left">Cargando...</p></div>`;
  }
  try {
    await ensureBooks();
    await goToChapter(file, chapter, segId);
  } catch (err) {
    console.error(err);
    renderError(`No se pudo abrir el resultado: ${escapeHtml(String((err as Error).message || err))}`);
  }
}

async function runSearch() {
  const input = document.getElementById("search-input") as HTMLInputElement | null;
  const statusEl = document.getElementById("search-status");
  if (!input) return;
  searchQuery = input.value;
  const qn = normalizeQuery(searchQuery);

  if (searchAbortController) {
    searchAbortController.abort();
    searchAbortController = null;
  }
  searchResults = [];
  searchVisibleCount = 50;
  renderSearchResults();

  if (qn.length < 2) {
    if (statusEl) statusEl.textContent = qn.length === 0 ? "Busca en la Reina-Valera 1909." : "Escribe al menos 2 caracteres.";
    return;
  }

  searchAbortController = new AbortController();
  const signal = searchAbortController.signal;
  if (statusEl) statusEl.textContent = "Buscando... (0/66 libros)";

  try {
    await searchLexical(searchQuery, {
      signal,
      onBatch: (results, progress) => {
        if (signal.aborted) return;
        searchResults = results;
        if (statusEl) statusEl.textContent = `Buscando... (${progress.done}/66 libros)`;
        renderSearchResults();
      },
    });
    if (statusEl && !signal.aborted) {
      if (searchResults.length === 0) {
        statusEl.textContent = `Sin resultados para «${searchQuery}».`;
      } else {
        statusEl.textContent = `${searchResults.length} resultado(s)`;
      }
    }
  } catch (err) {
    if (!signal.aborted) {
      if (statusEl) statusEl.textContent = `Error: ${(err as Error).message || err}`;
    }
  }
}

function initSearch() {
  const input = document.getElementById("search-input") as HTMLInputElement | null;
  const btn = document.getElementById("search-btn");
  if (!input || !btn) return;

  // Restaurar estado previo si existe
  if (searchQuery) {
    input.value = searchQuery;
  } else {
    const statusEl = document.getElementById("search-status");
    if (statusEl) statusEl.textContent = "Busca en la Reina-Valera 1909.";
  }
  renderSearchResults();

  btn.addEventListener("click", () => runSearch());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runSearch();
    }
  });
}

function initRouter() {
  const tabs = document.querySelectorAll<HTMLElement>('[data-tab]');
  const views = document.querySelectorAll<HTMLElement>('.view');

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
initSearch();
