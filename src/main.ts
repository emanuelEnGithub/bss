import { hello } from "./core/hello.js";
import {
  loadRV1909Index,
  loadRV1909Chapter,
} from "./core/rv1909Loader.ts";
import { toolById, renderMenu, saveNote } from "./core/tools.ts";
import { searchLexical, normalizeQuery } from "./core/search/lexical.ts";
import { openInterlinearSheet, openDictionarySheet } from "./ui/interlinearSheet.ts";
import { openCommentariesSheet } from "./ui/commentariesSheet.ts";
import type { SheetHost, VerseContext } from "./ui/interlinearSheet.ts";

const CORPUS_TITLE = "Reina Valera 1909";
const LOAD_TIMEOUT_MS = 10000;

type BookEntry = { file: string; bookName: string; chapters: number[] };
type Segment = { id: string; ref: string; text: string; number: number };
type ChapterRef = { file: string; chapter: number };

const ICON_PREV = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>`;
const ICON_NEXT = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>`;
const ICON_GRID = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="2" /><rect x="13.5" y="3.5" width="7" height="7" rx="2" /><rect x="3.5" y="13.5" width="7" height="7" rx="2" /><rect x="13.5" y="13.5" width="7" height="7" rx="2" /></svg>`;
const ICON_BACK = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5l-7 7 7 7" /></svg>`;

let books: BookEntry[] = [];
let chapterCache = new Map<string, Segment[]>();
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
// Cambia cada vez que se pinta o se cierra la hoja inferior (invalida cargas asíncronas viejas).
let sheetToken = 0;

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

function bookEntry(file: string): BookEntry | undefined {
  return books.find((b) => b.file === file);
}

function prevChapterRef(file: string, chapter: number): ChapterRef | null {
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

function nextChapterRef(file: string, chapter: number): ChapterRef | null {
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

async function loadChapter(bookFile: string, chapter: number): Promise<Segment[]> {
  const key = `${bookFile}_${chapter}`;
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const segments = await loadRV1909Chapter(bookFile, chapter);
  chapterCache.set(key, segments);
  return segments;
}

/** Prefetch silencioso en segundo plano del capítulo anterior/siguiente. */
function schedulePrefetchChapter(ref: ChapterRef | null) {
  if (!ref) return;
  const key = `${ref.file}_${ref.chapter}`;
  if (chapterCache.has(key)) return;
  const run = () => {
    loadChapter(ref.file, ref.chapter).catch(() => {
      /* el prefetch nunca muestra errores */
    });
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof ric === "function") ric(run, { timeout: 2000 });
  else setTimeout(run, 400);
}

/* ---------- Cabecera: píldoras de libro y capítulo ---------- */

function updateTopbar(bookName?: string, chapter?: number) {
  if (bookName !== undefined) {
    const bookEl = document.getElementById("book-pill-label");
    if (bookEl) bookEl.textContent = bookName;
  }
  if (chapter !== undefined) {
    const chapterEl = document.getElementById("chapter-pill-label");
    if (chapterEl) chapterEl.textContent = String(chapter);
  }
}

/* ---------- Lienzo de lectura ---------- */

function buildVersesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map(
      (s) => `
      <div class="verse" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
      </div>
    `
    )
    .join("");
}

/* Barra de herramientas única que se mueve al versículo activo (sin re-renderizar el capítulo) */
let verseActionsEl: HTMLElement | null = null;
function ensureVerseActions(): HTMLElement {
  if (!verseActionsEl) {
    verseActionsEl = document.createElement("div");
    verseActionsEl.className = "verse-actions";
    verseActionsEl.innerHTML = `
      <button type="button" class="action-pill" data-action="tool" data-tool="comentarios">Comentarios</button>
      <button type="button" class="action-pill" data-action="tool" data-tool="interlineal">Interlineal</button>
      <button type="button" class="action-pill action-plus" data-action="tool" data-tool="menu" aria-label="Más herramientas">+</button>`;
  }
  return verseActionsEl;
}

/** Aplica la selección visual del versículo con cambios mínimos en el DOM. */
function applySegmentSelection(id: string | null, scrollIntoView = false) {
  const container = document.getElementById("view-lectura");
  const versesDiv = container?.querySelector("#verses-container");
  if (!versesDiv) return;
  versesDiv.querySelectorAll(".verse.selected").forEach((el) => el.classList.remove("selected"));
  const actions = versesDiv.querySelector(".verse-actions");
  if (actions && actions.parentElement) actions.parentElement.removeChild(actions);
  if (!id) return;
  const verseEl = versesDiv.querySelector<HTMLElement>(`[data-segment-id="${id}"]`);
  if (!verseEl) return;
  verseEl.classList.add("selected");
  const toolbar = ensureVerseActions();
  verseEl.appendChild(toolbar);
  if (scrollIntoView) verseEl.scrollIntoView({ block: "nearest" });
}

function dockHtml(prev: ChapterRef | null, next: ChapterRef | null): string {
  const prevAttrs = prev
    ? `data-file="${prev.file}" data-chapter="${prev.chapter}"`
    : "disabled";
  const nextAttrs = next
    ? `data-file="${next.file}" data-chapter="${next.chapter}"`
    : "disabled";
  return `
    <div class="dock" role="navigation" aria-label="Navegación de capítulo">
      <button type="button" class="dock-btn side-btn nav-btn nav-prev" aria-label="Capítulo anterior" ${prevAttrs}>${ICON_PREV}</button>
      <button type="button" class="dock-btn dock-center" aria-label="Abrir índice de libros y capítulos" data-action="choose">${ICON_GRID}</button>
      <button type="button" class="dock-btn side-btn nav-btn nav-next" aria-label="Capítulo siguiente" ${nextAttrs}>${ICON_NEXT}</button>
    </div>`;
}

function readingPanelHtml(
  bookName: string,
  chapter: number | null,
  bodyHtml: string,
  prev: ChapterRef | null,
  next: ChapterRef | null
): string {
  const title =
    chapter !== null
      ? `${escapeHtml(bookName)}<span class="reading-chapter">${chapter}</span>`
      : escapeHtml(bookName);
  return `
    <div class="glass-panel reading-panel">
      <div class="reading-scroll" id="reading-scroll">
        <div class="reading-head">
          <h2 class="reading-title">${title}</h2>
          <p class="reading-subtitle">${escapeHtml(CORPUS_TITLE)}</p>
        </div>
        <div class="verses" id="verses-container">${bodyHtml}</div>
      </div>
      ${dockHtml(prev, next)}
    </div>`;
}

function attachReadingListeners(container: HTMLElement) {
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
    const segmentId = toolBtn.getAttribute("data-segment-id") || selectedSegmentId;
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
  container.innerHTML = readingPanelHtml(
    "Cargando…",
    null,
    `<div class="reading-state">Cargando índice…</div>`,
    null,
    null
  );

  try {
    const idxStart = performance.now();
    await ensureBooks();
    console.debug(`[perf] índice RV1909: ${(performance.now() - idxStart).toFixed(1)} ms`);
    const genesis = books.find((b) => b.file === "01") || books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    selectedBookFile = genesis.file;
    selectedChapter = genesis.chapters[0];
    selectedSegmentId = null;
    updateTopbar(genesis.bookName, genesis.chapters[0]);
    await goToChapter(genesis.file, genesis.chapters[0]);
  } catch (err) {
    console.error(err);
    renderError(`No se pudo cargar el índice: ${escapeHtml(String((err as Error).message || err))}`);
  }
}

async function goToChapter(file: string, chapter: number, targetSegmentId: string | null = null) {
  const entry = bookEntry(file);
  if (!entry) return;
  selectedBookFile = file;
  selectedChapter = chapter;
  selectedSegmentId = targetSegmentId;
  updateTopbar(entry.bookName, chapter);

  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = readingPanelHtml(
    entry.bookName,
    chapter,
    `<div class="reading-state">Cargando capítulo…</div>`,
    null,
    null
  );

  const loadStart = performance.now();
  const wasCached = chapterCache.has(`${file}_${chapter}`);
  try {
    const segments = await withTimeout(loadChapter(file, chapter), LOAD_TIMEOUT_MS);
    const prev = prevChapterRef(file, chapter);
    const next = nextChapterRef(file, chapter);
    // Si el usuario ya cambió de capítulo mientras cargaba, no pisar la vista.
    if (selectedBookFile !== file || selectedChapter !== chapter) return;
    container.innerHTML = readingPanelHtml(
      entry.bookName,
      chapter,
      buildVersesHtml(segments),
      prev,
      next
    );
    attachReadingListeners(container);
    const scrollEl = container.querySelector<HTMLElement>("#reading-scroll");
    if (scrollEl) scrollEl.scrollTop = 0;
    if (targetSegmentId && scrollEl) {
      applySegmentSelection(targetSegmentId, false);
      requestAnimationFrame(() => {
        const verseEl = scrollEl.querySelector(`[data-segment-id="${targetSegmentId}"]`);
        verseEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    console.debug(
      `[perf] capítulo ${file}_${chapter}: ${(performance.now() - loadStart).toFixed(1)} ms (${wasCached ? "memoria" : "carga/disco caché"})`
    );
    // Prefetch en segundo plano de los capítulos vecinos, sin bloquear la UI.
    schedulePrefetchChapter(next);
    schedulePrefetchChapter(prev);
  } catch (err) {
    console.error(err);
    if (selectedBookFile !== file || selectedChapter !== chapter) return;
    container.innerHTML = readingPanelHtml(
      entry.bookName,
      chapter,
      `<div class="reading-state">Error cargando capítulo: ${escapeHtml(String((err as Error).message || err))}</div>
       <button type="button" class="hello-btn" style="margin:14px 6px 0" onclick="location.reload()">Reintentar</button>`,
      null,
      null
    );
  }
}

function attachNavListeners(container: HTMLElement) {
  container.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.removeEventListener("click", onNavClick);
    btn.addEventListener("click", onNavClick);
  });
}

async function onNavClick(e: Event) {
  const btn = (e.target as HTMLElement).closest(".nav-btn") as HTMLButtonElement | null;
  if (!btn || btn.disabled || btn.hasAttribute("disabled")) return;
  const action = btn.getAttribute("data-action");
  if (action === "choose") {
    openChooser();
    return;
  }
  const file = btn.getAttribute("data-file");
  const chapter = parseInt(btn.getAttribute("data-chapter") || "", 10);
  if (!file || Number.isNaN(chapter)) return;
  await goToChapter(file, chapter);
}

function attachChooseListener(container: HTMLElement) {
  container.querySelectorAll('[data-action="choose"]').forEach((btn) => {
    btn.removeEventListener("click", onChooseClick);
    btn.addEventListener("click", onChooseClick);
  });
}

function onChooseClick(e: Event) {
  e.preventDefault();
  openChooser();
}

function renderError(message: string) {
  const container = document.getElementById("view-lectura");
  if (!container) return;
  container.innerHTML = readingPanelHtml(
    "Lectura",
    null,
    `<div class="reading-state">${message}</div>`,
    null,
    null
  );
}

function toggleSegment(id: string) {
  const nextId = selectedSegmentId === id ? null : id;
  selectedSegmentId = nextId;
  applySegmentSelection(nextId, nextId !== null);
}

/* ---------- Hojas inferiores ---------- */

type SheetHandler = (e: Event) => void;

function showSheet(title: string, html: string, handler: SheetHandler): number {
  sheetToken += 1;
  const sheet = document.getElementById("bottom-sheet");
  const titleEl = document.getElementById("sheet-title");
  const bodyEl = document.getElementById("sheet-body");
  if (!sheet || !titleEl || !bodyEl) return sheetToken;

  titleEl.textContent = title;
  bodyEl.innerHTML = html;
  bodyEl.scrollTop = 0;
  bodyEl.removeEventListener("click", onSheetClick);
  bodyEl.removeEventListener("input", onSheetInput);
  bodyEl.removeEventListener("click", onChooserClick);
  bodyEl.removeEventListener("click", onMenuClick);
  bodyEl.addEventListener("click", handler);
  sheet.classList.add("open");
  return sheetToken;
}

function openSheet(toolId: string, segmentId: string) {
  selectedSegmentId = segmentId;

  const key = `${selectedBookFile}_${selectedChapter}`;
  const segments = chapterCache.get(key);
  const seg = segments?.find((s) => s.id === segmentId);
  const ref = seg ? seg.ref : "";

  // Interlineal, Diccionario Strong y Comentarios: datos reales bajo demanda.
  if (
    (toolId === "interlineal" || toolId === "diccionario" || toolId === "comentarios") &&
    seg &&
    selectedBookFile &&
    selectedChapter !== null
  ) {
    const ctx: VerseContext = {
      bookFile: selectedBookFile,
      chapter: selectedChapter,
      verse: seg.number,
      ref: seg.ref,
    };
    const host: SheetHost = {
      setSheet: showSheet,
      token: () => sheetToken,
      body: () => document.getElementById("sheet-body"),
    };
    if (toolId === "interlineal") void openInterlinearSheet(host, ctx);
    else if (toolId === "diccionario") void openDictionarySheet(host, ctx);
    else void openCommentariesSheet(host, ctx);
    return;
  }

  const bodyEl = document.getElementById("sheet-body");
  if (!bodyEl) return;

  if (toolId === "menu") {
    showSheet(`Herramientas — ${ref}`, renderMenu(segmentId), onSheetClick);
  } else {
    const tool = toolById(toolId);
    if (!tool) return;
    showSheet(`${tool.label} — ${ref}`, tool.render(segmentId), onSheetClick);
  }
  bodyEl.addEventListener("input", onSheetInput);
}

function closeSheet() {
  sheetToken += 1;
  document.getElementById("bottom-sheet")?.classList.remove("open");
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
  saveNote(segmentId, (ta as HTMLTextAreaElement).value);
}

/* ---------- Menú principal (⋯) ---------- */

function openMenuSheet() {
  const items: [string, string][] = [
    ["lectura", "Lectura"],
    ["inicio", "Inicio"],
    ["buscador", "Buscador"],
    ["notas", "Notas"],
  ];
  const html = `<div class="sheet-tool-list">${items
    .map(([tab, label]) => `<button type="button" class="sheet-tool-btn" data-tab="${tab}">${label}</button>`)
    .join("")}</div>`;
  showSheet("Menú", html, onMenuClick);
}

function onMenuClick(e: Event) {
  const btn = (e.target as Element).closest("[data-tab]");
  if (!btn) return;
  const tab = btn.getAttribute("data-tab");
  if (!tab) return;
  closeSheet();
  switchTab(tab);
}

/* ---------- Selector propio de libros y capítulos ---------- */

async function openChooserFromTop(kind: "book" | "chapter") {
  try {
    await ensureBooks();
  } catch (err) {
    console.error(err);
    return;
  }
  if (kind === "chapter" && selectedBookFile) {
    openChaptersSheet(selectedBookFile);
  } else {
    openChooser();
  }
}

function openChooser() {
  showSheet("Elegir libro", chooserBooksHtml(), onChooserClick);
}

function openChaptersSheet(file: string) {
  const book = bookEntry(file);
  if (!book) {
    openChooser();
    return;
  }
  showSheet(book.bookName, chooserChaptersHtml(book.chapters, file), onChooserClick);
}

function chooserBooksHtml(): string {
  const list = books
    .map(
      (b) => `
      <button type="button" class="chooser-book-btn" data-file="${escapeHtml(b.file)}">
        <span class="chooser-book-name">${escapeHtml(b.bookName)}</span>
        <span class="chooser-book-chapters">${b.chapters.length} cap.</span>
      </button>
    `
    )
    .join("");
  return `<div class="chooser-view" id="chooser-books">
    <div class="chooser-list">${list}</div>
  </div>`;
}

function chooserChaptersHtml(chapters: number[], bookFile: string): string {
  const grid = chapters
    .map(
      (n) => `
      <button type="button" class="chooser-chapter-btn" data-chapter="${n}">${n}</button>
    `
    )
    .join("");
  return `<div class="chooser-view" id="chooser-chapters">
    <div class="chooser-header">
      <button type="button" class="chooser-back" data-action="back" data-file="${escapeHtml(bookFile)}" aria-label="Volver a libros">${ICON_BACK}</button>
      <h3>Capítulos</h3>
    </div>
    <div class="chooser-grid">${grid}</div>
  </div>`;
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
    if (!fileAttr) return;
    closeSheet();
    switchTab("lectura");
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
  body.scrollTop = 0;
}

function showChaptersView(file: string) {
  const book = bookEntry(file);
  if (!book) return;
  const body = document.getElementById("sheet-body");
  if (!body) return;
  const titleEl = document.getElementById("sheet-title");
  if (titleEl) titleEl.textContent = book.bookName;
  body.innerHTML = chooserChaptersHtml(book.chapters, file);
  body.scrollTop = 0;
}

/* ---------- Utilidades ---------- */

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("Tiempo de espera agotado")), ms);
  });
  return Promise.race([promise, timeout]).then((result: T) => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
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
  const startOrig = map[idx];
  const endOrig = map[idx + q.length - 1];
  const before = text.slice(0, startOrig);
  const match = text.slice(startOrig, endOrig + 1);
  const after = text.slice(endOrig + 1);
  return escapeHtml(before) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(after);
}

/* ---------- Buscador ---------- */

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
    html += `<button type="button" id="search-more" class="action-pill" style="align-self:flex-start;margin-top:8px;">Ver más</button>`;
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
  closeSheet();
  switchTab("lectura");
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
  const perfStart = performance.now();
  if (statusEl) statusEl.textContent = "Buscando... (0/66 libros)";

  try {
    await searchLexical(searchQuery, {
      signal,
      onBatch: (results, progress) => {
        if (signal.aborted) return;
        const changed = results.length !== searchResults.length;
        searchResults = results;
        if (statusEl) statusEl.textContent = `Buscando... (${progress.done}/66 libros)`;
        if (changed) renderSearchResults();
      },
    });
    if (statusEl && !signal.aborted) {
      console.debug(
        `[perf] búsqueda «${searchQuery}»: ${(performance.now() - perfStart).toFixed(1)} ms, ${searchResults.length} resultado(s)`
      );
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

/* ---------- Vistas y cabecera ---------- */

function switchTab(target: string) {
  const views = document.querySelectorAll<HTMLElement>(".view");
  views.forEach((v) => v.classList.remove("active"));
  const targetView = document.getElementById(`view-${target}`);
  targetView?.classList.add("active");

  if (target !== "lectura") {
    closeSheet();
    selectedSegmentId = null;
    applySegmentSelection(null);
  }

  if (target === "lectura" && !lecturaCargada) {
    lecturaCargada = true;
    void cargaLectura();
  }
}

function initTopbar() {
  document.getElementById("book-pill")?.addEventListener("click", () => {
    void openChooserFromTop("book");
  });
  document.getElementById("chapter-pill")?.addEventListener("click", () => {
    void openChooserFromTop("chapter");
  });
  document.getElementById("menu-pill")?.addEventListener("click", openMenuSheet);

  // Cierre por overlay o botones ✕ (cabecera de hoja y selector).
  document.addEventListener("click", (e) => {
    const closeEl = (e.target as Element | null)?.closest?.("[data-action='close']");
    if (closeEl) closeSheet();
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn") as HTMLButtonElement | null;
  const out = document.getElementById("hello-out") as HTMLParagraphElement | null;

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initTopbar();
initHello();
initSearch();
switchTab("lectura");
