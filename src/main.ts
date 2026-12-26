import { loadRV1909Index } from "./core/rv1909Loader.ts";
import {
  loadVersionsManifest,
  loadVersionChapter,
  clearVersionMemoryCache,
  versionById,
} from "./core/versionLoader.ts";
import type { VersionMeta } from "./core/versionLoader.ts";
import { openCompareSheet } from "./ui/compareSheet.ts";
import { toolById, renderMenu, saveNote } from "./core/tools.ts";
import { searchLexical, normalizeQuery, clearSearchCache } from "./core/search/lexical.ts";
import { openInterlinearSheet, openDictionarySheet } from "./ui/interlinearSheet.ts";
import { openCommentariesSheet } from "./ui/commentariesSheet.ts";
import type { SheetHost, VerseContext } from "./ui/interlinearSheet.ts";

type Segment = { id: string; ref: string; text: string; number: number };
type BookEntry = { file: string; bookName: string; chapters: number[] };
type ViewName = "home" | "lectura" | "buscador";

const CORPUS_TITLE = "Reina Valera 1909";
const LOAD_TIMEOUT_MS = 10000;

const NOTES_KEY = "study-suite-notes";
const LAST_KEY = "study-suite-last-read";
const ACTIVITY_KEY = "study-suite-activity";
const THEME_KEY = "study-suite-theme";
const FONT_KEY = "study-suite-fontsize";
const VERSION_KEY = "study-suite-version";
const DEFAULT_VERSION_ID = "rv1909";

const FONT_MIN = 14;
const FONT_MAX = 26;
const READ_ACTION_ORDER = ["comentarios", "interlineal"];

/* ---------- Estado ---------- */

let books: BookEntry[] = [];
let booksPromise: Promise<BookEntry[]> | null = null;
let chapterCache = new Map<string, Segment[]>();
let selectedBookFile: string | null = null;
let selectedChapter: number | null = null;
let selectedSegmentId: string | null = null;
let selectedVersionId = DEFAULT_VERSION_ID;
let versionsMeta: VersionMeta[] = [];
let versionsPromise: Promise<VersionMeta[]> | null = null;
let navPrev: { file: string; chapter: number } | null = null;
let navNext: { file: string; chapter: number } | null = null;
let lecturaCargada = false;
let currentView: ViewName = "home";
let searchReturnView: ViewName = "home";
let fontSize = 17;
// Cambia cada vez que se pinta o se cierra la hoja inferior (invalida cargas asíncronas viejas).
let sheetToken = 0;

let searchQuery = "";
let searchResults: { id: string; ref: string; number: number; chapter: number; text: string; bookFile: string }[] = [];
let searchVisibleCount = 50;
let searchAbortController: AbortController | null = null;

let chatMessages: { role: "user" | "assistant"; text: string }[] = [
  {
    role: "assistant",
    text: "Hola. Soy el asistente de estudio en modo local. El Chat IA estará disponible cuando se conecte la API.",
  },
];

const DAILY_VERSES = [
  { ref: "Juan 3:16", file: "43", chapter: 3, id: "10043003016", text: "Porque de tal manera amó Dios al mundo, que ha dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna." },
  { ref: "Salmos 23:1", file: "19", chapter: 23, id: "10019023001", text: "JEHOVÁ es mi pastor; nada me faltará." },
  { ref: "Filipenses 4:13", file: "50", chapter: 4, id: "10050004013", text: "Todo lo puedo en Cristo que me fortalece." },
  { ref: "Romanos 8:28", file: "45", chapter: 8, id: "10045008028", text: "Y sabemos que á los que á Dios aman, todas las cosas les ayudan á bien, es á saber, á los que conforme al propósito son llamados." },
  { ref: "Proverbios 3:5", file: "20", chapter: 3, id: "10020003005", text: "Fíate de Jehová de todo tu corazón, y no estribes en tu prudencia." },
  { ref: "Isaías 41:10", file: "23", chapter: 41, id: "10023041010", text: "No temas, que yo soy contigo; no desmayes, que yo soy tu Dios que te esfuerzo: siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia." },
  { ref: "Mateo 11:28", file: "40", chapter: 11, id: "10040011028", text: "Venid á mí todos los que estáis trabajados y cargados, que yo os haré descansar." },
  { ref: "Jeremías 29:11", file: "24", chapter: 29, id: "10024029011", text: "Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis." },
  { ref: "Salmos 119:105", file: "19", chapter: 119, id: "10019119105", text: "Lámpara es á mis pies tu palabra, y lumbrera á mi camino." },
];

/* ---------- Utilidades ---------- */

function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timeoutId: number | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error("Tiempo de espera agotado")), ms);
  });
  return Promise.race([promise, timeout]).then((result) => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    return result;
  });
}

function isDebug(): boolean {
  return new URLSearchParams(location.search).get("debug") === "1";
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function bookEntry(file: string): BookEntry | undefined {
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
    return { file: prevBook.file, chapter: prevBook.chapters[prevBook.chapters.length - 1] };
  }
  return null;
}

function nextChapterRef(file: string, chapter: number): { file: string; chapter: number } | null {
  const idx = books.findIndex((b) => b.file === file);
  if (idx < 0) return null;
  const book = books[idx];
  const chIdx = book.chapters.indexOf(chapter);
  if (chIdx < book.chapters.length - 1) return { file, chapter: book.chapters[chIdx + 1] };
  if (idx < books.length - 1) {
    const nextBook = books[idx + 1];
    return { file: nextBook.file, chapter: nextBook.chapters[0] };
  }
  return null;
}

async function ensureBooks(): Promise<BookEntry[]> {
  if (books.length > 0) return books;
  if (!booksPromise) {
    booksPromise = withTimeout(loadRV1909Index(), LOAD_TIMEOUT_MS)
      .then((loaded) => {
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

function chapterCacheKey(versionId: string, bookFile: string, chapter: number): string {
  return `${versionId}:${bookFile}_${chapter}`;
}

async function ensureVersions(): Promise<VersionMeta[]> {
  if (versionsMeta.length > 0) return versionsMeta;
  if (!versionsPromise) {
    versionsPromise = withTimeout(loadVersionsManifest(), LOAD_TIMEOUT_MS)
      .then((loaded) => {
        versionsMeta = loaded;
        if (!versionById(loaded, selectedVersionId)) selectedVersionId = DEFAULT_VERSION_ID;
        return loaded;
      })
      .catch((err) => {
        versionsPromise = null;
        throw err;
      });
  }
  return versionsPromise;
}

async function loadChapterFor(versionId: string, bookFile: string, chapter: number): Promise<Segment[] | null> {
  const key = chapterCacheKey(versionId, bookFile, chapter);
  const cached = chapterCache.get(key);
  if (cached) return cached;
  const segments = await loadVersionChapter(versionId, bookFile, chapter);
  if (segments) chapterCache.set(key, segments);
  return segments;
}

async function loadChapter(bookFile: string, chapter: number): Promise<Segment[] | null> {
  return loadChapterFor(selectedVersionId, bookFile, chapter);
}

function activeVersionMeta(): VersionMeta | undefined {
  return versionById(versionsMeta, selectedVersionId);
}

function setVersionDot(): void {
  const btn = byId("read-version-btn");
  if (!btn) return;
  btn.textContent = activeVersionMeta()?.shortName || selectedVersionId.toUpperCase();
  btn.setAttribute("data-version-id", selectedVersionId);
}

function complexityLabel(c: VersionMeta["complexity"]): string {
  return c === "compleja" ? "Compleja" : c === "comun" ? "Común" : "Simple";
}

function versionTagsHtml(v: VersionMeta): string {
  return `<span class="version-tag tag-complexity-${v.complexity}">${escapeHtml(complexityLabel(v.complexity))}</span><span class="version-tag tag-year">${escapeHtml(v.year)}</span>`;
}

function currentSelectedVerse(): number | null {
  if (!selectedSegmentId || !selectedBookFile || selectedChapter === null) return null;
  const segs = chapterCache.get(chapterCacheKey(selectedVersionId, selectedBookFile, selectedChapter));
  return segs?.find((s) => s.id === selectedSegmentId)?.number ?? null;
}

function refForSegment(segmentId: string): string {
  for (const segs of chapterCache.values()) {
    const seg = segs.find((s) => s.id === segmentId);
    if (seg) return seg.ref;
  }
  return "";
}

/* ---------- Persistencia local ---------- */

interface LastRead {
  file: string;
  chapter: number;
  bookName: string;
  at: string;
}

function getLastRead(): LastRead | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (typeof data?.file !== "string" || typeof data?.chapter !== "number") return null;
    return { file: data.file, chapter: data.chapter, bookName: String(data.bookName || ""), at: String(data.at || "") };
  } catch {
    return null;
  }
}

function saveLastRead(file: string, chapter: number, bookName: string): void {
  try {
    const data: LastRead = { file, chapter, bookName, at: new Date().toISOString() };
    localStorage.setItem(LAST_KEY, JSON.stringify(data));
  } catch {}
}

function lastReadLabel(): string {
  const last = getLastRead();
  return last ? `${last.bookName} ${last.chapter}` : "Sin lecturas";
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function loadActivity(): Record<string, number> {
  try {
    const data = JSON.parse(localStorage.getItem(ACTIVITY_KEY) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function recordActivity(): void {
  try {
    const data = loadActivity();
    const today = dayKey(new Date());
    data[today] = (Number(data[today]) || 0) + 1;
    const keys = Object.keys(data).sort();
    while (keys.length > 60) {
      const old = keys.shift();
      if (old) delete data[old];
    }
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(data));
  } catch {}
}

function loadNotes(): Record<string, string> {
  try {
    const data = JSON.parse(localStorage.getItem(NOTES_KEY) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

/* ---------- Tema y tamaño de letra ---------- */

function initTheme(): void {
  const t = localStorage.getItem(THEME_KEY);
  if (t === "light" || t === "dark") {
    document.documentElement.setAttribute("data-theme", t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "light" ? "#fbf8ff" : "#111318");
  }
}

function setTheme(theme: "dark" | "light"): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
  document.documentElement.setAttribute("data-theme", theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#fbf8ff" : "#111318");
}

function currentTheme(): "dark" | "light" {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

function applyFontSize(px: number): void {
  fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(px)));
  document.documentElement.style.setProperty("--reading-font", `${fontSize}px`);
}

function initFont(): void {
  const stored = parseInt(localStorage.getItem(FONT_KEY) || "", 10);
  applyFontSize(Number.isFinite(stored) ? stored : 17);
}

function changeFontSize(delta: number): void {
  applyFontSize(fontSize + delta);
  try {
    localStorage.setItem(FONT_KEY, String(fontSize));
  } catch {}
}

/* ---------- Navegación entre vistas ---------- */

function showView(name: ViewName): void {
  currentView = name;
  document.querySelectorAll<HTMLElement>(".view").forEach((v) => v.classList.remove("active"));
  byId(`view-${name}`)?.classList.add("active");
  if (name !== "lectura") {
    closeSheet();
    selectedSegmentId = null;
  }
  if (name === "home") renderHome();
  if (name === "buscador") {
    window.setTimeout(() => byId<HTMLInputElement>("search-input")?.focus(), 40);
  }
}

/* ---------- HOME ---------- */

function heroVerse(): (typeof DAILY_VERSES)[number] {
  const day = Math.floor(Date.now() / 86400000);
  return DAILY_VERSES[day % DAILY_VERSES.length];
}

function last7Days(): { key: string; label: string; count: number; today: boolean }[] {
  const activity = loadActivity();
  const days: { key: string; label: string; count: number; today: boolean }[] = [];
  const labels = ["D", "L", "M", "X", "J", "V", "S"];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const key = dayKey(d);
    days.push({ key, label: labels[d.getDay()], count: Number(activity[key]) || 0, today: i === 0 });
  }
  return days;
}

function statsBarsHtml(): string {
  const days = last7Days();
  const max = Math.max(1, ...days.map((d) => d.count));
  return days
    .map((d) => {
      const h = d.count > 0 ? Math.max(10, Math.round((d.count / max) * 82)) : 4;
      const cls = d.count > 0 ? `stats-bar${d.today ? " today" : ""}` : "stats-bar empty";
      return `<div class="stats-bar-wrap" title="${d.key}: ${d.count}">
        <div class="${cls}" style="height:${h}%"></div>
        <div class="stats-day">${d.label}</div>
      </div>`;
    })
    .join("");
}

function statsTotal(): number {
  return last7Days().reduce((sum, d) => sum + d.count, 0);
}

function statsHtml(): string {
  const total = statsTotal();
  const note =
    total === 0
      ? `<div class="stats-empty-note">Aún no hay actividad. Abre un capítulo para empezar.</div>`
      : `<div class="stats-empty-note">${total} capítulo(s) abierto(s) en los últimos 7 días.</div>`;
  return `<div class="stats-chart">${statsBarsHtml()}</div>${note}`;
}

function renderHome(): void {
  const verse = heroVerse();
  const verseText = byId("hero-verse-text");
  const verseRef = byId("hero-verse-ref");
  if (verseText) verseText.textContent = verse.text;
  if (verseRef) verseRef.textContent = `${verse.ref} · ${CORPUS_TITLE}`;

  const lastSub = byId("home-last-sub");
  if (lastSub) lastSub.textContent = lastReadLabel();

  const chart = byId("home-stats-chart");
  if (chart) chart.innerHTML = statsBarsHtml();
  const note = byId("home-stats-note");
  if (note) {
    const total = statsTotal();
    note.textContent = total === 0 ? "Aún no hay actividad" : `${total} capítulo(s) en 7 días`;
  }
}

async function openLastRead(): Promise<void> {
  const last = getLastRead();
  if (!last) {
    openSheetView(
      "Última lectura",
      `<p class="sheet-placeholder">Todavía no hay lecturas guardadas en este dispositivo.</p>
       <button class="m3-btn btn-filled" data-nav="genesis">Abrir Génesis 1</button>`,
      {
        click: (e) => {
          if ((e.target as Element).closest('[data-nav="genesis"]')) {
            closeSheet();
            void openInReading("01", 1);
          }
        },
      }
    );
    return;
  }
  await openInReading(last.file, last.chapter);
}

async function openRandomVerse(): Promise<void> {
  try {
    await ensureBooks();
    if (books.length === 0) return;
    const book = books[Math.floor(Math.random() * books.length)];
    const chapter = book.chapters[Math.floor(Math.random() * book.chapters.length)];
    const segments = await loadChapterFor(DEFAULT_VERSION_ID, book.file, chapter);
    const seg = segments && segments.length ? segments[Math.floor(Math.random() * segments.length)] : null;
    showView("lectura");
    await goToChapter(book.file, chapter, DEFAULT_VERSION_ID, seg ? seg.id : null);
  } catch (err) {
    console.error(err);
    showToastSheet("Texto aleatorio", `<p class="sheet-placeholder">No se pudo abrir un texto aleatorio: ${escapeHtml(String((err as Error).message || err))}</p>`);
  }
}

function showToastSheet(title: string, html: string): void {
  openSheetView(title, html);
}

function initHome(): void {
  byId("home-account-btn")?.addEventListener("click", openAccountSheet);
  byId("home-settings-btn")?.addEventListener("click", openSettingsSheet);
  byId("home-last-btn")?.addEventListener("click", () => void openLastRead());
  byId("home-tools-btn")?.addEventListener("click", () => openToolsSheet("home"));
  byId("home-news-btn")?.addEventListener("click", openNewsSheet);
  byId("home-random-btn")?.addEventListener("click", () => void openRandomVerse());
  byId("home-notes-btn")?.addEventListener("click", openNotesSheet);
  byId("home-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-chat-btn")?.addEventListener("click", openChatSheet);
  byId("hero-read-btn")?.addEventListener("click", () => {
    const v = heroVerse();
    void openInReading(v.file, v.chapter, v.id);
  });
}

/* ---------- LECTURA ---------- */

function buildVersesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((s) => {
      const selected = s.id === selectedSegmentId;
      return `
      <div class="verse ${selected ? "selected" : ""}" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
        ${
          selected
            ? `<div class="verse-actions">
          ${READ_ACTION_ORDER.map(
            (id) => `<button class="chip" data-action="tool" data-tool="${id}" data-segment-id="${s.id}">${escapeHtml(toolById(id)?.label || id)}</button>`
          ).join("")}
          <button class="chip chip-plus" data-action="tool" data-tool="menu" data-segment-id="${s.id}" aria-label="Más herramientas">+</button>
        </div>`
            : ""
        }
      </div>`;
    })
    .join("");
}

function setReadingHeader(bookName: string, chapter: number | null): void {
  const bookBtn = byId("read-book-btn");
  const chBtn = byId("read-chapter-btn");
  if (bookBtn) bookBtn.textContent = `${bookName} ▾`;
  if (chBtn) chBtn.textContent = `${chapter !== null ? chapter : "…"} ▾`;
}

function setDockNav(prev: { file: string; chapter: number } | null, next: { file: string; chapter: number } | null): void {
  navPrev = prev;
  navNext = next;
  const prevBtn = byId<HTMLButtonElement>("dock-prev");
  const nextBtn = byId<HTMLButtonElement>("dock-next");
  if (prevBtn) prevBtn.disabled = !prev;
  if (nextBtn) nextBtn.disabled = !next;
}

function setDockLoading(): void {
  setDockNav(null, null);
}

function renderChapter(bookName: string, chapter: number, segments: Segment[]): void {
  const container = byId("verses-container");
  if (!container) return;
  setReadingHeader(bookName, chapter);
  container.innerHTML = buildVersesHtml(segments);
}

async function cargarLectura(): Promise<void> {
  const container = byId("verses-container");
  if (container) container.innerHTML = `<p class="reading-placeholder">Cargando índice…</p>`;
  try {
    await ensureBooks();
    await ensureVersions();
    const genesis = books.find((b) => b.file === "01") || books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    await goToChapter(genesis.file, genesis.chapters[0], selectedVersionId);
  } catch (err) {
    console.error(err);
    renderReadingError(`No se pudo cargar el índice: ${String((err as Error).message || err)}`);
  }
}

function renderReadingError(message: string): void {
  const container = byId("verses-container");
  if (!container) return;
  container.innerHTML = `<div class="reading-error">
    <p>${escapeHtml(message)}</p>
    <button class="m3-btn btn-tonal" data-action="retry-reading">Reintentar</button>
  </div>`;
  container.querySelector('[data-action="retry-reading"]')?.addEventListener("click", () => {
    lecturaCargada = false;
    void cargarLectura();
    lecturaCargada = true;
  });
}

async function goToChapter(
  file: string,
  chapter: number,
  versionId: string = selectedVersionId,
  targetSegmentId: string | null = null,
  opts: { preserveScroll?: boolean } = {}
): Promise<void> {
  const entry = bookEntry(file);
  if (!entry) return;
  selectedBookFile = file;
  selectedChapter = chapter;
  selectedVersionId = versionId;
  selectedSegmentId = targetSegmentId;

  const canvas = byId("reading-canvas");
  const prevScroll = opts.preserveScroll && canvas ? canvas.scrollTop : 0;

  setReadingHeader(entry.bookName, chapter);
  setVersionDot();
  setDockLoading();
  const container = byId("verses-container");
  if (container) container.innerHTML = `<p class="reading-placeholder">Cargando capítulo…</p>`;
  if (!opts.preserveScroll) canvas?.scrollTo({ top: 0 });

  try {
    const segments = await withTimeout(loadChapterFor(versionId, file, chapter), LOAD_TIMEOUT_MS);
    // Si el usuario navegó a otro capítulo o versión mientras cargaba, descartar.
    if (selectedBookFile !== file || selectedChapter !== chapter || selectedVersionId !== versionId) return;

    const prev = prevChapterRef(file, chapter);
    const next = nextChapterRef(file, chapter);
    setDockNav(prev, next);

    if (!segments) {
      const meta = activeVersionMeta();
      if (container) {
        container.innerHTML = `<div class="reading-error">
          <p>${escapeHtml(meta?.shortName || versionId)} no incluye ${escapeHtml(entry.bookName)} ${chapter} en esta versión.</p>
          <button class="m3-btn btn-tonal" data-action="switch-rv1909">Abrir en RV1909</button>
        </div>`;
        container.querySelector('[data-action="switch-rv1909"]')?.addEventListener("click", () => {
          void switchVersion(DEFAULT_VERSION_ID);
        });
      }
      return;
    }

    renderChapter(entry.bookName, chapter, segments);

    saveLastRead(file, chapter, entry.bookName);
    recordActivity();

    // Prefetch silencioso del capítulo siguiente en la misma versión.
    if (next) {
      const key = chapterCacheKey(versionId, next.file, next.chapter);
      if (!chapterCache.has(key)) {
        loadChapterFor(versionId, next.file, next.chapter).catch(() => {});
      }
    }

    if (canvas) {
      if (opts.preserveScroll) {
        canvas.scrollTop = prevScroll;
      } else {
        canvas.scrollTop = 0;
        if (targetSegmentId) {
          requestAnimationFrame(() => {
            const el = canvas.querySelector(`[data-segment-id="${targetSegmentId}"]`);
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          });
        }
      }
    }
  } catch (err) {
    console.error(err);
    if (selectedBookFile !== file || selectedChapter !== chapter || selectedVersionId !== versionId) return;
    renderReadingError(`Error cargando capítulo: ${String((err as Error).message || err)}`);
  }
}

async function switchVersion(versionId: string, opts: { preserveScroll?: boolean } = {}): Promise<void> {
  if (versionId === selectedVersionId) {
    setVersionDot();
    return;
  }
  selectedVersionId = versionId;
  try {
    localStorage.setItem(VERSION_KEY, versionId);
  } catch {}
  setVersionDot();
  if (selectedBookFile && selectedChapter !== null && lecturaCargada) {
    await goToChapter(selectedBookFile, selectedChapter, versionId, selectedSegmentId, {
      preserveScroll: opts.preserveScroll ?? true,
    });
  }
}

function openVersionSheet(): void {
  void ensureVersions()
    .then(() => {
      const rows = versionsMeta
        .map((v) => {
          const active = v.id === selectedVersionId;
          return `<button class="version-item ${active ? "active" : ""}" data-version-id="${escapeHtml(v.id)}">
            <span class="version-item-main">
              <span class="version-short">${escapeHtml(v.shortName)}</span>
              <span class="version-name">${escapeHtml(v.name)}</span>
            </span>
            <span class="version-tags">${versionTagsHtml(v)}</span>
          </button>`;
        })
        .join("");
      openSheetView(
        "Versión",
        `<div class="version-list">${rows}</div>
         <p class="sheet-placeholder">Desliza horizontalmente en la lectura para cambiar de versión.</p>`,
        {
          click: (e) => {
            const btn = (e.target as Element).closest("[data-version-id]");
            if (!btn) return;
            const id = btn.getAttribute("data-version-id");
            if (!id) return;
            closeSheet();
            void switchVersion(id);
          },
        }
      );
    })
    .catch((err) => {
      openSheetView("Versión", `<p class="sheet-placeholder">No se pudo cargar el manifiesto de versiones: ${escapeHtml(String((err as Error).message || err))}</p>`);
    });
}

async function openInReading(file: string, chapter: number, targetSegmentId: string | null = null): Promise<void> {
  showView("lectura");
  lecturaCargada = true;
  try {
    await ensureBooks();
    await ensureVersions();
    if (!bookEntry(file)) {
      renderReadingError(`No se encontró el libro ${file}.`);
      return;
    }
    await goToChapter(file, chapter, selectedVersionId, targetSegmentId);
  } catch (err) {
    console.error(err);
    renderReadingError(`No se pudo abrir el capítulo: ${String((err as Error).message || err)}`);
  }
}

function toggleSegment(id: string): void {
  selectedSegmentId = selectedSegmentId === id ? null : id;
  if (!selectedBookFile || selectedChapter === null) return;
  const container = byId("verses-container");
  if (!container) return;
  const segments = chapterCache.get(chapterCacheKey(selectedVersionId, selectedBookFile, selectedChapter));
  if (!segments) return;
  container.innerHTML = buildVersesHtml(segments);
}

function onVersesClick(e: Event): void {
  const toolBtn = (e.target as Element).closest("[data-action='tool']");
  if (toolBtn) {
    e.stopPropagation();
    const toolId = toolBtn.getAttribute("data-tool");
    const segmentId = toolBtn.getAttribute("data-segment-id");
    if (toolId && segmentId) openTool(toolId, segmentId);
    return;
  }
  const verseEl = (e.target as Element).closest("[data-segment-id]");
  if (!verseEl) return;
  const id = verseEl.getAttribute("data-segment-id");
  if (id) toggleSegment(id);
}

function initReading(): void {
  byId("read-home-btn")?.addEventListener("click", () => showView("home"));
  byId("read-book-btn")?.addEventListener("click", () => openChooser());
  byId("read-chapter-btn")?.addEventListener("click", () => {
    if (selectedBookFile) openChooser(selectedBookFile);
    else openChooser();
  });
  byId("read-version-btn")?.addEventListener("click", openVersionSheet);

  byId("verses-container")?.addEventListener("click", onVersesClick);
  initReadingSwipe();

  byId("dock-chat")?.addEventListener("click", openChatSheet);
  byId("dock-tools")?.addEventListener("click", () => openToolsSheet("reading"));
  byId("dock-settings")?.addEventListener("click", openSettingsSheet);
  byId("dock-prev")?.addEventListener("click", () => {
    if (navPrev) void goToChapter(navPrev.file, navPrev.chapter);
  });
  byId("dock-next")?.addEventListener("click", () => {
    if (navNext) void goToChapter(navNext.file, navNext.chapter);
  });
}

/* ---------- Swipe horizontal para cambiar de versión ---------- */

const SWIPE_THRESHOLD_PX = 70;

function swipeVersion(direction: 1 | -1): void {
  if (versionsMeta.length < 2) return;
  const idx = versionsMeta.findIndex((v) => v.id === selectedVersionId);
  if (idx < 0) return;
  const nextIdx = (idx + direction + versionsMeta.length) % versionsMeta.length;
  void switchVersion(versionsMeta[nextIdx].id, { preserveScroll: true });
}

function initReadingSwipe(): void {
  const canvas = byId("reading-canvas");
  if (!canvas) return;

  let startX = 0;
  let startY = 0;
  let tracking = false;
  let lockedHorizontal = false;
  let activePointer: number | null = null;

  const onStart = (x: number, y: number, pointerId: number) => {
    startX = x;
    startY = y;
    tracking = true;
    lockedHorizontal = false;
    activePointer = pointerId;
  };
  const onMove = (x: number, y: number) => {
    if (!tracking || lockedHorizontal) return;
    const dx = Math.abs(x - startX);
    const dy = Math.abs(y - startY);
    if (dy > 12 && dy > dx) {
      // Scroll vertical: abandonar el gesto.
      tracking = false;
      activePointer = null;
      return;
    }
    if (dx > 12 && dx > dy * 1.5) lockedHorizontal = true;
  };
  const onEnd = (x: number) => {
    if (!tracking) return;
    const dx = x - startX;
    tracking = false;
    activePointer = null;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    // Deslizar a la izquierda → siguiente versión; a la derecha → anterior.
    swipeVersion(dx < 0 ? 1 : -1);
  };

  canvas.addEventListener("pointerdown", (e) => {
    if ((e.target as Element).closest(".verse-actions")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    onStart(e.clientX, e.clientY, e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (activePointer !== e.pointerId) return;
    onMove(e.clientX, e.clientY);
  });
  canvas.addEventListener("pointerup", (e) => {
    if (activePointer !== e.pointerId) return;
    onEnd(e.clientX);
  });
  canvas.addEventListener("pointercancel", () => {
    tracking = false;
    activePointer = null;
  });
  // Respaldo para navegadores móviles con eventos touch sin pointer.
  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (activePointer !== null || e.touches.length !== 1) return;
      if ((e.target as Element).closest(".verse-actions")) return;
      onStart(e.touches[0].clientX, e.touches[0].clientY, -1);
    },
    { passive: true }
  );
  canvas.addEventListener(
    "touchmove",
    (e) => {
      if (activePointer !== -1 || e.touches.length !== 1) return;
      onMove(e.touches[0].clientX, e.touches[0].clientY);
    },
    { passive: true }
  );
  canvas.addEventListener("touchend", (e) => {
    if (activePointer !== -1) return;
    const t = e.changedTouches[0];
    if (t) onEnd(t.clientX);
  });
  canvas.addEventListener("touchcancel", () => {
    if (activePointer === -1) {
      tracking = false;
      activePointer = null;
    }
  });
}

/* ---------- Hojas inferiores (M3) ---------- */

interface SheetHandlers {
  click?: (e: MouseEvent) => void;
  input?: (e: Event) => void;
  keydown?: (e: KeyboardEvent) => void;
}

function openSheetView(title: string, html: string, handlers?: SheetHandlers): void {
  const sheet = byId("bottom-sheet");
  const titleEl = byId("sheet-title");
  const body = byId("sheet-body");
  if (!sheet || !titleEl || !body) return;
  sheetToken += 1;
  titleEl.textContent = title;
  body.innerHTML = html;
  body.scrollTop = 0;
  body.onclick = handlers?.click ?? null;
  body.oninput = handlers?.input ?? null;
  body.onkeydown = handlers?.keydown ?? null;
  sheet.classList.add("open");
  sheet.setAttribute("aria-hidden", "false");
}

function closeSheet(): void {
  sheetToken += 1;
  const sheet = byId("bottom-sheet");
  if (!sheet) return;
  sheet.classList.remove("open");
  sheet.setAttribute("aria-hidden", "true");
}

function initSheetChrome(): void {
  const sheet = byId("bottom-sheet");
  if (!sheet) return;
  sheet.querySelectorAll('[data-action="close"]').forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      closeSheet();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeSheet();
  });
}

function onToolSheetClick(e: MouseEvent): void {
  const btn = (e.target as Element).closest("[data-tool]");
  if (!btn) return;
  const toolId = btn.getAttribute("data-tool");
  const segmentId = btn.getAttribute("data-segment-id") || selectedSegmentId;
  if (!toolId || !segmentId) return;
  openTool(toolId, segmentId);
}

function onNoteInput(e: Event): void {
  const ta = (e.target as Element).closest("textarea[data-segment-id]");
  if (!ta) return;
  const segmentId = ta.getAttribute("data-segment-id");
  if (!segmentId) return;
  saveNote(segmentId, (ta as HTMLTextAreaElement).value);
}

async function openVerseFromConcordance(file: string, chapter: number, verse: number): Promise<void> {
  try {
    const segments = (await loadChapterFor(DEFAULT_VERSION_ID, file, chapter)) || [];
    const seg = segments.find((s) => s.number === verse);
    closeSheet();
    await openInReading(file, chapter, seg ? seg.id : null);
  } catch (err) {
    console.error(err);
  }
}

function makeSheetHost(): SheetHost {
  return {
    setSheet: (title, html, handler) => {
      openSheetView(title, html, { click: (e) => handler(e) });
      return sheetToken;
    },
    token: () => sheetToken,
    body: () => byId("sheet-body"),
    openVerse: (file, chapter, verse) => void openVerseFromConcordance(file, chapter, verse),
    verseLabel: (file, chapter, verse) => `${bookEntry(file)?.bookName || file} ${chapter}:${verse}`,
    close: () => closeSheet(),
  };
}

function openTool(toolId: string, segmentId: string): void {
  if (toolId === "menu") {
    const ref = refForSegment(segmentId);
    openSheetView(`Herramientas${ref ? ` — ${ref}` : ""}`, renderMenu(segmentId), { click: onToolSheetClick });
    return;
  }
  if (toolId === "buscador") {
    openSearchFrom(currentView);
    return;
  }

  // Interlineal, Diccionario Strong y Comparador: datos reales bajo demanda.
  const key =
    selectedBookFile && selectedChapter !== null
      ? chapterCacheKey(selectedVersionId, selectedBookFile, selectedChapter)
      : "";
  const seg = segmentId ? chapterCache.get(key)?.find((s) => s.id === segmentId) : undefined;
  const verseCtx: VerseContext | null =
    seg && selectedBookFile && selectedChapter !== null
      ? { bookFile: selectedBookFile, chapter: selectedChapter, verse: seg.number, ref: seg.ref }
      : null;
  const host = makeSheetHost();

  if (toolId === "comparar") {
    void openCompare({ bookFile: selectedBookFile || "01", chapter: selectedChapter ?? 1, verse: seg?.number ?? 1 });
    return;
  }

  if (verseCtx && toolId === "comentarios") {
    void openCommentariesSheet(host, verseCtx);
    return;
  }
  if (verseCtx && toolId === "interlineal") {
    void openInterlinearSheet(host, verseCtx);
    return;
  }
  if (toolId === "diccionario" || toolId === "strong") {
    const ctx: VerseContext = verseCtx || { bookFile: "", chapter: 0, verse: 0, ref: "" };
    void openDictionarySheet(host, ctx);
    return;
  }

  const tool = toolById(toolId);
  if (!tool) return;
  const ref = refForSegment(segmentId);
  openSheetView(`${tool.label}${ref ? ` — ${ref}` : ""}`, tool.render(segmentId), {
    click: onToolSheetClick,
    input: onNoteInput,
  });
}

const GENERAL_TOOLS: { key: string; label: string; short: string; ico: string }[] = [
  { key: "buscador", label: "Buscador", short: "RV1909", ico: "⌕" },
  { key: "comparar", label: "Comparador de versiones", short: "Diff", ico: "⇄" },
  { key: "comentarios", label: "Comentarios", short: "Versículo", ico: "❝" },
  { key: "interlineal", label: "Interlineal", short: "Versículo", ico: "Aa" },
  { key: "diccionario", label: "Diccionario Strong", short: "Versículo", ico: "G" },
  { key: "notas", label: "Notas", short: "Guardadas", ico: "✎" },
  { key: "estadisticas", label: "Estadísticas", short: "Actividad", ico: "▥" },
];

/* ---------- Comparador de versiones (herramienta global y contextual) ---------- */

function openCompare(initial: { bookFile: string; chapter: number; verse: number }): void {
  openCompareSheet(
    {
      setSheet: (title, html, handler) => {
        openSheetView(title, html, { click: (e) => handler(e) });
        return sheetToken;
      },
      token: () => sheetToken,
      body: () => byId("sheet-body"),
      close: () => closeSheet(),
    },
    initial,
    { bookName: (file) => bookEntry(file)?.bookName || file }
  );
}

function openToolsSheet(source: "home" | "reading"): void {
  const seg = source === "reading" ? selectedSegmentId : null;
  const verseSection = seg
    ? `<div class="sheet-section-label">Versículo seleccionado</div>
       <div class="sheet-tool-list">${renderMenu(seg)}</div>`
    : `<p class="sheet-placeholder">Toca un versículo en Lectura para ver sus herramientas.</p>`;

  const general = GENERAL_TOOLS.map(
    (t) => `<button class="sheet-tool-btn" data-general="${t.key}">
      <span class="tool-ico" aria-hidden="true">${t.ico}</span>
      <span>${escapeHtml(t.label)}</span>
      <small>${escapeHtml(t.short)}</small>
    </button>`
  ).join("");

  openSheetView(
    "Herramientas",
    `${verseSection}
     <div class="sheet-section-label">Herramientas generales</div>
     <div class="sheet-tool-list">${general}</div>`,
    {
      click: (e) => {
        const toolBtn = (e.target as Element).closest("[data-tool]");
        if (toolBtn) {
          const id = toolBtn.getAttribute("data-tool");
          const sid = toolBtn.getAttribute("data-segment-id") || selectedSegmentId;
          if (id && sid) openTool(id, sid);
          return;
        }
        const gen = (e.target as Element).closest("[data-general]");
        if (!gen) return;
        const key = gen.getAttribute("data-general");
        if (key === "buscador") {
          openSearchFrom(currentView);
        } else if (key === "comparar") {
          openCompare({
            bookFile: selectedBookFile || "01",
            chapter: selectedChapter ?? 1,
            verse: currentSelectedVerse() ?? 1,
          });
        } else if (key === "notas") {
          openNotesSheet();
        } else if (key === "estadisticas") {
          openStatsSheet();
        } else if (key === "comentarios" || key === "interlineal" || key === "diccionario") {
          if (selectedSegmentId || key === "diccionario") {
            openTool(key, selectedSegmentId || "");
          } else {
            const label = GENERAL_TOOLS.find((t) => t.key === key)?.label || key;
            openSheetView(
              label,
              `<p class="sheet-placeholder">Selecciona un versículo en la vista Lectura para usar ${escapeHtml(label)}.</p>`
            );
          }
        }
      },
    }
  );
}

function openReadingMenuSheet(): void {
  const items = [
    { key: "buscador", label: "Buscador", ico: "⌕" },
    { key: "notas", label: "Notas", ico: "✎" },
    { key: "ajustes", label: "Ajustes", ico: "⚙" },
    ...(isDebug() ? [{ key: "diagnostico", label: "Diagnóstico", ico: "◈" }] : []),
  ];
  const html = `<div class="sheet-tool-list">${items
    .map(
      (i) => `<button class="sheet-tool-btn" data-sheet-nav="${i.key}">
        <span class="tool-ico" aria-hidden="true">${i.ico}</span><span>${escapeHtml(i.label)}</span>
      </button>`
    )
    .join("")}</div>`;
  openSheetView("Opciones", html, {
    click: (e) => {
      const btn = (e.target as Element).closest("[data-sheet-nav]");
      if (!btn) return;
      const key = btn.getAttribute("data-sheet-nav");
      if (key === "buscador") openSearchFrom(currentView);
      else if (key === "notas") openNotesSheet();
      else if (key === "ajustes") openSettingsSheet();
      else if (key === "diagnostico") openDiagSheet();
    },
  });
}

function openNotesSheet(): void {
  const notes = loadNotes();
  const entries = Object.entries(notes).filter(([, text]) => typeof text === "string" && text.trim().length > 0);
  const html = entries.length
    ? `<div class="note-list">${entries
        .map(([id, text]) => {
          const ref = refForSegment(id);
          return `<div class="note-item" data-segment-id="${escapeHtml(id)}">
            <div class="note-item-ref">${escapeHtml(ref || id)}</div>
            <div class="note-item-text">${escapeHtml(text)}</div>
          </div>`;
        })
        .join("")}</div>`
    : `<p class="sheet-placeholder">Aún no hay notas guardadas. Abre un versículo en Lectura, toca <strong>+</strong> y elige <strong>Notas</strong>.</p>`;
  openSheetView("Notas", html);
}

function openStatsSheet(): void {
  const notes = Object.entries(loadNotes()).filter(([, t]) => typeof t === "string" && t.trim().length > 0).length;
  const html = `${statsHtml()}
    <div class="sheet-section-label">Resumen</div>
    <div class="diag-list">
      <div class="diag-row"><span>Última lectura</span><span>${escapeHtml(lastReadLabel())}</span></div>
      <div class="diag-row"><span>Capítulos abiertos (7 días)</span><span>${statsTotal()}</span></div>
      <div class="diag-row"><span>Notas guardadas</span><span>${notes}</span></div>
      <div class="diag-row"><span>Capítulos en memoria</span><span>${chapterCache.size}</span></div>
    </div>`;
  openSheetView("Estadísticas", html);
}

function openNewsSheet(): void {
  const news = [
    { title: "Nuevo inicio tipo dashboard", body: "La pantalla principal reúne última lectura, herramientas, estadísticas y accesos rápidos." },
    { title: "Diseño Material You", body: "Nueva interfaz con superficies tonales, formas redondeadas y sin efectos de cristal." },
    { title: "Lectura con dock inferior", body: "Chat IA, capítulo anterior, herramientas, capítulo siguiente y ajustes siempre a mano." },
    { title: "Todo funciona offline", body: "Los textos RV1909 se cargan por capítulos y se guardan en caché local." },
  ];
  const html = news
    .map((n) => `<div class="news-item"><h4>${escapeHtml(n.title)}</h4><p>${escapeHtml(n.body)}</p></div>`)
    .join("");
  openSheetView("Noticias", html);
}

function openAccountSheet(): void {
  openSheetView(
    "Cuenta",
    `<p class="sheet-placeholder">Sesión local · sin inicio de sesión.</p>
     <div class="diag-list">
       <div class="diag-row"><span>Estado</span><span>Sin sesión</span></div>
       <div class="diag-row"><span>Última lectura</span><span>${escapeHtml(lastReadLabel())}</span></div>
       <div class="diag-row"><span>Datos</span><span>Solo en este dispositivo</span></div>
     </div>
     <p class="sheet-placeholder" style="margin-top:12px">Tus notas, estadísticas y ajustes se guardan en el almacenamiento local del navegador.</p>`
  );
}

function diagHtml(): string {
  const rows: [string, string][] = [
    ["Vista actual", currentView],
    ["Libros en índice", String(books.length)],
    ["Capítulos en memoria", String(chapterCache.size)],
    ["Buscador", searchResults.length ? `${searchResults.length} resultados` : searchQuery ? "sin resultados" : "inactivo"],
    ["Última lectura", lastReadLabel()],
    ["Tema", currentTheme()],
    ["Tamaño de letra", `${fontSize}px`],
    ["Notas guardadas", String(Object.keys(loadNotes()).filter((k) => (loadNotes()[k] || "").trim()).length)],
    ["Modo debug", isDebug() ? "?debug=1 activo" : "no"],
    ["Service Worker", "serviceWorker" in navigator ? (navigator.serviceWorker.controller ? "activo" : "disponible") : "no soportado"],
    ["IndexedDB", "indexedDB" in window ? "disponible" : "no soportado"],
  ];
  return `<div class="diag-list">${rows
    .map(([k, v]) => `<div class="diag-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
    .join("")}</div>`;
}

function openDiagSheet(): void {
  openSheetView("Diagnóstico", diagHtml());
}

async function clearCaches(): Promise<string> {
  const memCount = chapterCache.size;
  chapterCache.clear();
  clearVersionMemoryCache();
  clearSearchCache();
  let deleted = 0;
  try {
    if ("indexedDB" in window) {
      const idb = indexedDB as IDBFactory & { databases?: () => Promise<{ name?: string }[]> };
      const dbs = typeof idb.databases === "function" ? await idb.databases() : [];
      for (const db of dbs) {
        if (!db.name) continue;
        await new Promise<void>((resolve) => {
          const req = indexedDB.deleteDatabase(db.name as string);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        });
        deleted++;
      }
    }
  } catch {}
  return `Cachés limpiadas: ${deleted} base(s) IndexedDB y ${memCount} capítulo(s) en memoria.`;
}

function openSettingsSheet(): void {
  const theme = currentTheme();
  const html = `
    <div class="setting-row">
      <div>
        <div class="setting-label">Tema</div>
        <div class="setting-desc">Oscuro por defecto</div>
      </div>
      <div class="segmented" role="group" aria-label="Tema">
        <button data-setting="theme" data-value="dark" class="${theme === "dark" ? "active" : ""}">Oscuro</button>
        <button data-setting="theme" data-value="light" class="${theme === "light" ? "active" : ""}">Claro</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Tamaño de letra</div>
        <div class="setting-desc">Texto de lectura</div>
      </div>
      <div class="stepper">
        <button data-font="dec" aria-label="Reducir letra">−</button>
        <span id="font-size-val">${fontSize} px</span>
        <button data-font="inc" aria-label="Aumentar letra">+</button>
      </div>
    </div>
    <div class="setting-row">
      <div>
        <div class="setting-label">Cachés</div>
        <div class="setting-desc">IndexedDB, buscador y capítulos en memoria</div>
      </div>
      <button class="m3-btn btn-tonal" data-action="clear-cache">Limpiar</button>
    </div>
    <div class="cache-status" id="cache-status"></div>
    <div class="sheet-section-label">Diagnóstico</div>
    ${diagHtml()}`;

  openSheetView("Configuración", html, {
    click: (e) => {
      const target = e.target as Element;
      const themeBtn = target.closest("[data-setting='theme']");
      if (themeBtn) {
        const value = themeBtn.getAttribute("data-value");
        if (value === "light" || value === "dark") {
          setTheme(value);
          openSettingsSheet();
        }
        return;
      }
      const fontBtn = target.closest("[data-font]");
      if (fontBtn) {
        changeFontSize(fontBtn.getAttribute("data-font") === "inc" ? 1 : -1);
        const val = byId("font-size-val");
        if (val) val.textContent = `${fontSize} px`;
        return;
      }
      const clearBtn = target.closest("[data-action='clear-cache']");
      if (clearBtn) {
        const status = byId("cache-status");
        if (status) status.textContent = "Limpiando…";
        void clearCaches().then((msg) => {
          const st = byId("cache-status");
          if (st) st.textContent = msg;
        });
      }
    },
  });
}

/* ---------- Chat IA (placeholder offline) ---------- */

function chatThreadHtml(): string {
  return chatMessages
    .map((m) => `<div class="chat-msg ${m.role}">${escapeHtml(m.text)}</div>`)
    .join("");
}

function sendChat(): void {
  const input = byId<HTMLInputElement>("chat-input");
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  chatMessages.push({ role: "user", text });
  chatMessages.push({
    role: "assistant",
    text: "Modo offline: el Chat IA todavía no está conectado a una API. Pronto podrás hacer preguntas sobre el texto bíblico aquí.",
  });
  input.value = "";
  const thread = byId("chat-thread");
  if (thread) thread.innerHTML = chatThreadHtml();
  const body = byId("sheet-body");
  if (body) body.scrollTop = body.scrollHeight;
}

function openChatSheet(): void {
  const html = `
    <div class="chat-thread" id="chat-thread">${chatThreadHtml()}</div>
    <div class="chat-form">
      <input id="chat-input" type="text" placeholder="Escribe tu pregunta…" autocomplete="off" />
      <button class="m3-btn btn-filled" data-chat-send>Enviar</button>
    </div>`;
  openSheetView("Chat IA", html, {
    click: (e) => {
      if ((e.target as Element).closest("[data-chat-send]")) sendChat();
    },
    keydown: (e) => {
      if (e.key === "Enter" && (e.target as Element).id === "chat-input") {
        e.preventDefault();
        sendChat();
      }
    },
  });
}

/* ---------- Selector de libros y capítulos ---------- */

function chooserBooksHtml(): string {
  const list = books
    .map(
      (b) => `<button class="chooser-book-btn" data-chooser-file="${escapeHtml(b.file)}">
        <span>${escapeHtml(b.bookName)}</span>
        <span class="chooser-book-chapters">${b.chapters.length} cap.</span>
      </button>`
    )
    .join("");
  return `<div class="chooser-view" id="chooser-books"><div class="chooser-list">${list}</div></div>`;
}

function chooserChaptersHtml(file: string, bookName: string, chapters: number[]): string {
  const grid = chapters
    .map(
      (n) =>
        `<button class="chooser-chapter-btn ${selectedBookFile === file && selectedChapter === n ? "current" : ""}" data-chooser-file="${escapeHtml(file)}" data-chooser-chapter="${n}">${n}</button>`
    )
    .join("");
  return `<div class="chooser-view" id="chooser-chapters">
    <button class="chooser-book-btn" data-chooser-back="1"><span>◀ Todos los libros</span><span class="chooser-book-chapters">${escapeHtml(bookName)}</span></button>
    <div class="chooser-grid">${grid}</div>
  </div>`;
}

let chooserBookName = "";

function openChooser(startFile?: string): void {
  void ensureBooks()
    .then(() => {
      if (startFile) {
        const book = bookEntry(startFile);
        if (book) return showChaptersView(book.file);
      }
      showBooksView();
    })
    .catch((err) => {
      openSheetView("Elegir libro", `<p class="sheet-placeholder">No se pudo cargar el índice: ${escapeHtml(String((err as Error).message || err))}</p>`);
    });
}

function chooserClick(e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("[data-chooser-back]")) {
    showBooksView();
    return;
  }
  const chapterBtn = target.closest("[data-chooser-chapter]");
  if (chapterBtn) {
    const chapter = parseInt(chapterBtn.getAttribute("data-chooser-chapter") || "", 10);
    const file = chapterBtn.getAttribute("data-chooser-file") || "";
    if (file && Number.isFinite(chapter)) {
      closeSheet();
      void openInReading(file, chapter);
    }
    return;
  }
  const fileBtn = target.closest("[data-chooser-file]");
  if (fileBtn) {
    const file = fileBtn.getAttribute("data-chooser-file");
    if (file) showChaptersView(file);
  }
}

function showBooksView(): void {
  openSheetView("Elegir libro", chooserBooksHtml(), { click: chooserClick });
}

function showChaptersView(file: string): void {
  const book = bookEntry(file);
  if (!book) {
    showBooksView();
    return;
  }
  chooserBookName = book.bookName;
  openSheetView(chooserBookName, chooserChaptersHtml(file, book.bookName, book.chapters), { click: chooserClick });
}

/* ---------- BUSCADOR ---------- */

function highlightMatch(text: string, query: string): string {
  const q = normalizeQuery(query);
  if (!q) return escapeHtml(text);
  const normText = normalizeQuery(text);
  const idx = normText.indexOf(q);
  if (idx < 0) return escapeHtml(text);

  const map: number[] = [];
  let norm = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const n = ch.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (/\s/.test(n)) {
      if (norm.length > 0 && norm[norm.length - 1] !== " ") {
        norm += " ";
        map.push(i);
      }
      continue;
    }
    for (let k = 0; k < n.length; k++) {
      norm += n[k];
      map.push(i);
    }
  }
  const startOrig = map[idx];
  const endOrig = map[idx + q.length - 1];
  if (startOrig === undefined || endOrig === undefined) return escapeHtml(text);
  const before = text.slice(0, startOrig);
  const match = text.slice(startOrig, endOrig + 1);
  const after = text.slice(endOrig + 1);
  return escapeHtml(before) + "<mark>" + escapeHtml(match) + "</mark>" + escapeHtml(after);
}

function renderSearchResults(): void {
  const resultsEl = byId("search-results");
  if (!resultsEl) return;

  const qn = normalizeQuery(searchQuery);
  if (qn.length < 2 || searchResults.length === 0) {
    resultsEl.innerHTML = "";
    return;
  }

  const shown = searchResults.slice(0, searchVisibleCount);
  let html = shown
    .map(
      (r) => `<div class="m3-card search-result" data-file="${r.bookFile}" data-chapter="${r.chapter}" data-segment="${r.id}">
      <div class="search-ref">${escapeHtml(r.ref)}</div>
      <div class="search-text">${highlightMatch(r.text, searchQuery)}</div>
    </div>`
    )
    .join("");

  if (searchVisibleCount < searchResults.length) {
    html += `<button id="search-more" class="m3-btn btn-tonal">Ver más</button>`;
  }

  resultsEl.innerHTML = html;
}

function onSearchResultsClick(e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("#search-more")) {
    searchVisibleCount += 50;
    renderSearchResults();
    return;
  }
  const card = target.closest(".search-result");
  if (!card) return;
  const file = card.getAttribute("data-file");
  const chapter = parseInt(card.getAttribute("data-chapter") || "", 10);
  const segId = card.getAttribute("data-segment");
  if (file && Number.isFinite(chapter)) {
    void navigateToVerse(file, chapter, segId || null);
  }
}

async function navigateToVerse(file: string, chapter: number, segId: string | null): Promise<void> {
  await openInReading(file, chapter, segId);
}

async function runSearch(): Promise<void> {
  const input = byId<HTMLInputElement>("search-input");
  const statusEl = byId("search-status");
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
  if (statusEl) statusEl.textContent = "Buscando… (0/66 libros)";

  try {
    await searchLexical(searchQuery, {
      signal,
      onBatch: (results, progress) => {
        if (signal.aborted) return;
        searchResults = results;
        if (statusEl) statusEl.textContent = `Buscando… (${progress.done}/66 libros)`;
        renderSearchResults();
      },
    });
    if (statusEl && !signal.aborted) {
      if (searchResults.length === 0) statusEl.textContent = `Sin resultados para «${searchQuery}».`;
      else statusEl.textContent = `${searchResults.length} resultado(s)`;
    }
  } catch (err) {
    if (!signal.aborted) {
      if (statusEl) statusEl.textContent = `Error: ${(err as Error).message || err}`;
    }
  }
}

function openSearchFrom(from: ViewName): void {
  searchReturnView = from === "buscador" ? "home" : from;
  closeSheet();
  showView("buscador");
}

function initSearch(): void {
  const input = byId<HTMLInputElement>("search-input");
  const btn = byId("search-btn");
  const statusEl = byId("search-status");
  if (statusEl && !statusEl.textContent) statusEl.textContent = "Busca en la Reina-Valera 1909.";
  renderSearchResults();
  btn?.addEventListener("click", () => void runSearch());
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  });
  byId("search-results")?.addEventListener("click", onSearchResultsClick);
  byId("search-back-btn")?.addEventListener("click", () => showView(searchReturnView));
}

/* ---------- Arranque ---------- */

function init(): void {
  try {
    const storedVersion = localStorage.getItem(VERSION_KEY);
    if (storedVersion) selectedVersionId = storedVersion;
  } catch {}
  initTheme();
  initFont();
  initSheetChrome();
  initHome();
  initReading();
  initSearch();
  setVersionDot();

  renderHome();
  void ensureVersions()
    .then(() => setVersionDot())
    .catch(() => {});
  void ensureBooks()
    .then(() => {
      if (currentView === "lectura" && !lecturaCargada) {
        lecturaCargada = true;
        void cargarLectura();
      }
    })
    .catch(() => {});
}

init();
