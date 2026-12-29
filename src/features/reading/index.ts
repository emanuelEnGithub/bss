import { parseIndexReference } from "../../core/rv1909Loader.ts";
import { VersionUnavailableError } from "../../core/versionLoader.ts";
import { getBookIntro } from "../../core/bookIntros.ts";
import { renderMarkdown, renderIntroImages } from "../../core/markdown.ts";
import { loadCrossrefs, type Crossref } from "../../core/crossrefs.ts";
import { HL_COLORS, HL_COLOR_LABELS, verseHighlightOf } from "../../core/highlights.ts";
import { loadHighlightsFor } from "../../core/highlightStore.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { icon } from "../../ui/icons.ts";
import { closeDropdown, openDropdown } from "../../ui/dropdown.ts";
import { state, type Segment, LOAD_TIMEOUT_MS, VERSION_KEY } from "../../app/state.ts";
import {
  escapeHtml,
  withTimeout,
  byId,
  bookEntry,
  prevChapterRef,
  nextChapterRef,
  ensureBooks,
  chapterKey,
  versionLabel,
  complexityLabel,
  ensureVersions,
  loadChapter,
  passageUnavailableMessage,
  resolveSegmentIdByNumber,
} from "../../app/data.ts";
import { saveLastRead, recordActivity } from "../../app/prefs.ts";
import { closeSheet, openSheetView } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import {
  getVerseActions,
  registerAction,
  registerInit,
  registerView,
  runAction,
} from "../../app/registry.ts";
import { emit, on } from "../../app/bus.ts";

// Swipe horizontal entre versiones: recorrido mínimo del gesto.
const SWIPE_MIN_PX = 60;
const SWIPE_MAX_PX = 80;

function verseHlControls(s: Segment): string {
  const vh = verseHighlightOf(loadHighlightsFor(state.currentVersionId, s.id));
  const dots = HL_COLORS.map(
    (c) =>
      `<button type="button" class="verse-hl-dot" data-verse-hl="${c}" data-segment-id="${s.id}" aria-pressed="${
        vh?.color === c
      }" aria-label="Resaltar versículo en ${escapeHtml(HL_COLOR_LABELS[c] || c)}" title="${escapeHtml(
        HL_COLOR_LABELS[c] || c
      )}" style="--hl:${c}"></button>`
  ).join("");
  return `<div class="verse-hl" role="group" aria-label="Resaltar versículo">${dots}<button type="button" class="chip verse-hl-remove" data-verse-hl-remove="1" data-segment-id="${
    s.id
  }" ${vh ? "" : "disabled"}>Quitar</button></div>`;
}

function buildVersesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((s) => {
      const selected = s.id === state.selectedSegmentId;
      return `
      <div class="verse ${selected ? "selected" : ""}" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>
        ${
          selected
            ? `<div class="verse-xrefs" data-xrefs-verse="${s.number}"></div>
        <div class="verse-actions">
          ${getVerseActions().map(
            (a) => `<button class="chip" data-action="tool" data-tool="${escapeHtml(a.id)}" data-segment-id="${s.id}">${escapeHtml(a.label)}</button>`
          ).join("")}
          ${verseHlControls(s)}
          <button class="chip chip-plus" data-action="tool" data-tool="menu" data-segment-id="${s.id}" aria-label="Más herramientas">${icon(
            "add",
            { label: "Más herramientas" }
          )}</button>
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
  const verBtn = byId("read-version-btn");
  if (bookBtn) bookBtn.textContent = bookName;
  if (chBtn) chBtn.textContent = `${chapter !== null ? chapter : "…"}`;
  if (verBtn) verBtn.textContent = versionLabel();
}

function setDockNav(prev: { file: string; chapter: number } | null, next: { file: string; chapter: number } | null): void {
  state.navPrev = prev;
  state.navNext = next;
  const prevBtn = byId<HTMLButtonElement>("dock-prev");
  const nextBtn = byId<HTMLButtonElement>("dock-next");
  if (prevBtn) prevBtn.disabled = !prev;
  if (nextBtn) nextBtn.disabled = !next;
}

function setDockLoading(): void {
  setDockNav(null, null);
}

function renderIntroSlot(html: string): void {
  const canvas = byId("reading-canvas");
  const container = byId("verses-container");
  if (!canvas || !container) return;
  let slot = byId("chapter-intro-slot");
  if (!slot) {
    slot = document.createElement("div");
    slot.id = "chapter-intro-slot";
    slot.addEventListener("click", onVersesClick);
    canvas.insertBefore(slot, container);
  }
  slot.innerHTML = html;
}

function renderChapter(bookName: string, chapter: number, segments: Segment[], introHtml = ""): void {
  const container = byId("verses-container");
  if (!container) return;
  setReadingHeader(bookName, chapter);
  renderIntroSlot(introHtml);
  container.innerHTML = buildVersesHtml(segments);
  void applySelectedCrossrefs();
}

async function cargarLectura(): Promise<void> {
  const container = byId("verses-container");
  if (container) container.innerHTML = skeletonHtml("reading");
  try {
    await ensureBooks();
    const genesis = state.books.find((b) => b.file === "01") || state.books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    await goToChapter(genesis.file, genesis.chapters[0]);
  } catch (err) {
    console.error(err);
    renderReadingError("No se pudo cargar el índice.");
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
    state.lecturaCargada = false;
    void cargarLectura();
    state.lecturaCargada = true;
  });
}

async function goToChapter(
  file: string,
  chapter: number,
  target: string | number | null = null
): Promise<void> {
  const entry = bookEntry(file);
  if (!entry) return;
  // Versión pedida al iniciar la carga: si cambia mientras se espera, descartar el render viejo.
  const versionAtStart = state.currentVersionId;
  state.selectedBookFile = file;
  state.selectedChapter = chapter;
  // Resuelve el objetivo a un número de versículo cuando es posible (ids RV1909).
  let targetVerse: number | null = null;
  let targetIdHint: string | null = null;
  if (typeof target === "number" && Number.isFinite(target)) {
    targetVerse = target;
  } else if (typeof target === "string" && target) {
    targetIdHint = target;
    const parsed = parseIndexReference(target);
    if (parsed && typeof parsed.verse === "number") targetVerse = parsed.verse;
  }
  state.selectedSegmentId = targetIdHint;

  setReadingHeader(entry.bookName, chapter);
  setDockLoading();
  renderIntroSlot("");
  const container = byId("verses-container");
  if (container) container.innerHTML = skeletonHtml("reading");
  byId("reading-canvas")?.scrollTo({ top: 0 });

  try {
    const segments = await withTimeout(loadChapter(file, chapter, versionAtStart), LOAD_TIMEOUT_MS);
    // Si el usuario navegó a otro capítulo o cambió de versión mientras cargaba, descartar.
    if (state.selectedBookFile !== file || state.selectedChapter !== chapter || state.currentVersionId !== versionAtStart) return;

    const intro = chapter === 1 ? await getBookIntro(file).catch(() => null) : null;
    if (state.selectedBookFile !== file || state.selectedChapter !== chapter || state.currentVersionId !== versionAtStart) return;
    // Resuelve el id de segmento en la versión actual por número de versículo.
    let resolvedSegmentId: string | null = null;
    if (targetIdHint) {
      const byIdHint = segments.find((s) => s.id === targetIdHint);
      if (byIdHint) resolvedSegmentId = byIdHint.id;
    }
    if (!resolvedSegmentId && targetVerse !== null) {
      // El id cambia entre versiones (BES, RV1865, Oso, VBL, BLM): se resuelve por número.
      resolvedSegmentId = await resolveSegmentIdByNumber(file, chapter, targetVerse, versionAtStart);
    }
    state.selectedSegmentId = resolvedSegmentId;
    const introHtml = intro
      ? `<div class="chapter-intro-row"><button type="button" class="chip chapter-intro-btn" data-action="chapter-intro" data-intro-file="${escapeHtml(file)}">Introducción a ${escapeHtml(entry.bookName)}</button></div>`
      : "";
    renderChapter(entry.bookName, chapter, segments, introHtml);
    emit("chapter:loaded", { file, chapter, versionId: versionAtStart });
    emit("verse:selected", { segmentId: state.selectedSegmentId });
    const prev = prevChapterRef(file, chapter);
    const next = nextChapterRef(file, chapter);
    setDockNav(prev, next);

    saveLastRead(file, chapter, entry.bookName);
    recordActivity();

    // Prefetch silencioso del capítulo siguiente.
    if (next) {
      const key = chapterKey(next.file, next.chapter, versionAtStart);
      if (!state.chapterCache.has(key)) {
        loadChapter(next.file, next.chapter, versionAtStart).catch(() => {});
      }
    }

    if (targetVerse !== null && !resolvedSegmentId) {
      openSheetView(
        "Pasaje no disponible",
        `<p class="sheet-placeholder">${escapeHtml(passageUnavailableMessage(versionAtStart))}</p>`,
        {
          click: (e) => {
            if ((e.target as Element).closest("[data-action='close']")) closeSheet();
          },
        }
      );
    }

    const canvas = byId("reading-canvas");
    if (canvas) canvas.scrollTop = 0;
    if (resolvedSegmentId && canvas) {
      requestAnimationFrame(() => {
        const el = canvas.querySelector(`[data-segment-id="${resolvedSegmentId}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  } catch (err) {
    console.error(err);
    if (state.selectedBookFile !== file || state.selectedChapter !== chapter || state.currentVersionId !== versionAtStart) return;
    if (err instanceof VersionUnavailableError) {
      renderReadingError(err.message);
      return;
    }
    renderReadingError("No se pudo cargar el capítulo.");
  }
}

async function openInReading(file: string, chapter: number, target: string | number | null = null): Promise<void> {
  showView("lectura");
  state.lecturaCargada = true;
  try {
    await ensureBooks();
    if (!bookEntry(file)) {
      renderReadingError("No se encontró el libro.");
      return;
    }
    await goToChapter(file, chapter, target);
  } catch (err) {
    console.error(err);
    renderReadingError("No se pudo abrir el capítulo.");
  }
}

function toggleSegment(id: string): void {
  state.selectedSegmentId = state.selectedSegmentId === id ? null : id;
  emit("verse:selected", { segmentId: state.selectedSegmentId });
  if (!state.selectedBookFile || state.selectedChapter === null) return;
  const container = byId("verses-container");
  if (!container) return;
  const segments = state.chapterCache.get(chapterKey(state.selectedBookFile, state.selectedChapter));
  if (!segments) return;
  container.innerHTML = buildVersesHtml(segments);
  void applySelectedCrossrefs();
}

async function applySelectedCrossrefs(): Promise<void> {
  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  const segId = state.selectedSegmentId;
  if (!file || chapter === null || !segId) return;
  const container = byId("verses-container");
  if (!container) return;
  const seg = state.chapterCache.get(chapterKey(file, chapter))?.find((s) => s.id === segId);
  if (!seg) return;
  let refs: Crossref[] = [];
  try {
    const map = await loadCrossrefs(file, chapter);
    refs = map[String(seg.number)] || [];
  } catch {
    return;
  }
  if (state.selectedBookFile !== file || state.selectedChapter !== chapter || state.selectedSegmentId !== segId) return;
  if (!refs.length) return;
  const box = container.querySelector(".verse.selected .verse-xrefs") as HTMLElement | null;
  if (!box) return;
  box.innerHTML = `<button type="button" class="xref-toggle" data-action="xref-toggle" aria-expanded="false">Referencias cruzadas (${refs.length}) ${icon(
    "expand_more"
  )}</button>
    <div class="xref-list" hidden>${refs
      .map(
        (r) =>
          `<button type="button" class="xref-pill" data-action="xref-link" data-file="${escapeHtml(r.bookFile)}" data-chapter="${r.chapter}" data-verse="${r.verse}">${escapeHtml(r.label)}</button>`
      )
      .join("")}</div>`;
}

function onVersesClick(e: Event): void {
  const xrefToggle = (e.target as Element).closest("[data-action='xref-toggle']");
  if (xrefToggle) {
    e.stopPropagation();
    const list = xrefToggle.parentElement?.querySelector(".xref-list") as HTMLElement | null;
    if (list) {
      const opening = list.hasAttribute("hidden");
      if (opening) list.removeAttribute("hidden");
      else list.setAttribute("hidden", "");
      xrefToggle.setAttribute("aria-expanded", opening ? "true" : "false");
      xrefToggle.classList.toggle("is-open", opening);
      xrefToggle.innerHTML = `Referencias cruzadas (${list.children.length}) ${icon(
        opening ? "expand_less" : "expand_more"
      )}`;
    }
    return;
  }
  const xrefLink = (e.target as Element).closest("[data-action='xref-link']");
  if (xrefLink) {
    e.stopPropagation();
    e.preventDefault();
    const file = xrefLink.getAttribute("data-file") || "";
    const chapter = parseInt(xrefLink.getAttribute("data-chapter") || "", 10);
    const verse = parseInt(xrefLink.getAttribute("data-verse") || "", 10);
    if (file && Number.isFinite(chapter) && Number.isFinite(verse)) {
      void openInReading(file, chapter, verse);
    }
    return;
  }
  const introBtn = (e.target as Element).closest("[data-action='chapter-intro']");
  if (introBtn) {
    e.stopPropagation();
    const file = introBtn.getAttribute("data-intro-file") || state.selectedBookFile || "";
    if (file) void openBookIntroSheet(file);
    return;
  }
  // Los controles de resaltado de versículo los gestiona la feature de resaltados.
  if ((e.target as Element).closest(".verse-hl")) {
    e.stopPropagation();
    return;
  }
  const toolBtn = (e.target as Element).closest("[data-action='tool']");
  if (toolBtn) {
    e.stopPropagation();
    const toolId = toolBtn.getAttribute("data-tool");
    const segmentId = toolBtn.getAttribute("data-segment-id");
    if (toolId && segmentId) runAction("tools:open", toolId, segmentId);
    return;
  }
  const verseEl = (e.target as Element).closest("[data-segment-id]");
  if (!verseEl) return;
  // No re-renderizar si el usuario está seleccionando texto: destruiría la selección.
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) return;
  const id = verseEl.getAttribute("data-segment-id");
  if (id) toggleSegment(id);
}

function initReading(): void {
  byId("read-home-btn")?.addEventListener("click", () => showView("home"));
  for (const id of ["read-book-btn", "read-book-arrow"]) {
    byId(id)?.addEventListener("click", () => {
      const anchor = chooserAnchor("read-book-btn");
      if (anchor) void openBooksPanel(anchor);
    });
  }
  for (const id of ["read-chapter-btn", "read-chapter-arrow"]) {
    byId(id)?.addEventListener("click", () => {
      const anchor = chooserAnchor("read-chapter-btn");
      if (!anchor) return;
      const file = state.selectedBookFile;
      if (file && bookEntry(file)) openChaptersPanel(anchor, file);
      else void openBooksPanel(anchor);
    });
  }
  for (const id of ["read-version-btn", "read-version-arrow"]) {
    byId(id)?.addEventListener("click", () => {
      const anchor = chooserAnchor("read-version-btn");
      if (anchor) void openVersionPanel(anchor);
    });
  }
  byId("read-search-btn")?.addEventListener("click", () => runAction("search:open", state.currentView));

  byId("verses-container")?.addEventListener("click", onVersesClick);
  initVersionSwipe();

  byId("dock-chat")?.addEventListener("click", () => runAction("home:chat"));
  byId("dock-tools")?.addEventListener("click", () => runAction("tools:openTools", "reading"));
  byId("dock-settings")?.addEventListener("click", () => runAction("settings:open"));
  byId("dock-prev")?.addEventListener("click", () => {
    if (state.navPrev) void goToChapter(state.navPrev.file, state.navPrev.chapter);
  });
  byId("dock-next")?.addEventListener("click", () => {
    if (state.navNext) void goToChapter(state.navNext.file, state.navNext.chapter);
  });
}

function wireIntroImageFallback(root: HTMLElement | null): void {
  root?.querySelectorAll<HTMLImageElement>("img.intro-img").forEach((img) => {
    const degrade = () => {
      if (img.dataset.fallback) return;
      img.dataset.fallback = "1";
      const placeholder = document.createElement("div");
      placeholder.className = "intro-img-placeholder";
      placeholder.setAttribute("role", "img");
      placeholder.setAttribute("aria-label", img.alt || "Imagen no disponible");
      placeholder.textContent = "Imagen no disponible";
      img.replaceWith(placeholder);
    };
    img.addEventListener("error", degrade);
    if (img.complete && img.naturalWidth === 0) degrade();
  });
}

async function openBookIntroSheet(bookFile: string): Promise<void> {
  const book = bookEntry(bookFile);
  const bookName = book?.bookName || bookFile;
  const title = `Introducción a ${bookName}`;
  openSheetView(title, skeletonHtml("sheet", 6));
  const intro = await getBookIntro(bookFile).catch(() => null);
  if (!intro) {
    openSheetView(title, `<div class="sheet-state"><p class="sheet-placeholder">Introducción no disponible</p></div>`);
    return;
  }
  const markdown = String(intro.markdown || intro.extract || "").trim();
  const body = markdown ? renderMarkdown(markdown) : `<p class="sheet-placeholder">Introducción no disponible</p>`;
  const images = renderIntroImages(intro.images);
  const html = `<div class="intro-body">
      ${images}
      ${body}
      <p class="intro-source">Fuente: <a href="${escapeHtml(intro.url)}" target="_blank" rel="noopener noreferrer">Wikipedia</a> (${escapeHtml(intro.license || "CC BY-SA 4.0")})</p>
      <button type="button" class="m3-btn btn-tonal intro-back" data-action="intro-close">Volver</button>
    </div>`;
  openSheetView(title, html, {
    click: (e) => {
      if ((e.target as Element).closest("[data-action='intro-close']")) closeSheet();
    },
  });
  byId("bottom-sheet")?.classList.add("sheet-full");
  wireIntroImageFallback(byId("sheet-body"));
}

/* ---------- Selector de versión y swipe ---------- */

function versionsPanelHtml(): string {
  const rows = state.versions.map((v) => {
    const active = v.id === state.currentVersionId;
    return `<button type="button" role="option" aria-selected="${active}" class="dd-row dd-version${active ? " is-current" : ""}" data-version="${escapeHtml(v.id)}">
      <span class="dd-row-label">${escapeHtml(v.name)}</span>
      <span class="dd-row-note">${escapeHtml(complexityLabel(v.complexity))} · ${v.year}</span>
      ${active ? `<span class="dd-check">${icon("check", { label: "Versión actual" })}</span>` : ""}
    </button>`;
  });
  return `<div class="dd-list" role="listbox" aria-label="Versiones">${rows.join("")}</div>`;
}

async function openVersionPanel(anchor: HTMLElement): Promise<void> {
  try {
    await ensureVersions();
  } catch {
    return;
  }
  openDropdown({
    anchor,
    title: "Versión",
    body: versionsPanelHtml(),
    onSelect: (e) => {
      const btn = (e.target as Element).closest("[data-version]");
      if (!btn) return;
      const id = btn.getAttribute("data-version");
      closeDropdown();
      if (id) void switchVersion(id);
    },
  });
}

async function switchVersion(id: string): Promise<void> {
  if (id === state.currentVersionId) return;
  state.currentVersionId = id;
  emit("version:changed", { id });
  try {
    localStorage.setItem(VERSION_KEY, id);
  } catch {}
  state.selectedSegmentId = null;
  const canvas = byId("reading-canvas");
  const keepScroll = canvas ? canvas.scrollTop : 0;
  setReadingHeader(bookEntry(state.selectedBookFile || "")?.bookName || "Lectura", state.selectedChapter);
  if (state.selectedBookFile && state.selectedChapter !== null) {
    await goToChapter(state.selectedBookFile, state.selectedChapter);
    if (state.currentVersionId === id && canvas) canvas.scrollTop = keepScroll;
  }
}

/** Pasa a la versión siguiente (+1) o anterior (−1) de la lista. */
async function cycleVersion(direction: number): Promise<void> {
  try {
    await ensureVersions();
  } catch {
    return;
  }
  if (state.versions.length < 2) return;
  const idx = state.versions.findIndex((v) => v.id === state.currentVersionId);
  const next = state.versions[(idx + direction + state.versions.length) % state.versions.length];
  if (next) await switchVersion(next.id);
}

/** Swipe horizontal de 60–80 px sobre el texto para cambiar de versión. */
function initVersionSwipe(): void {
  const canvas = byId("reading-canvas");
  if (!canvas) return;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let tracking = false;

  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) {
        tracking = false;
        return;
      }
      tracking = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchend",
    (e) => {
      if (!tracking) return;
      tracking = false;
      const touch = e.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const distance = Math.abs(dx);
      if (distance < SWIPE_MIN_PX || Math.abs(dy) > distance) return;
      // Gestos rápidos y largos también cuentan; los lentos deben quedar en 60–80 px.
      const isFlick = Date.now() - startTime <= 250;
      if (distance > SWIPE_MAX_PX && !isFlick) return;
      void cycleVersion(dx < 0 ? 1 : -1);
    },
    { passive: true }
  );
}

/* ---------- Selector de libros y capítulos ---------- */

function chooserAnchor(id: string): HTMLElement | null {
  const btn = byId(id);
  if (!btn) return null;
  return (btn.closest(".split-pill") as HTMLElement | null) || btn;
}

function booksPanelHtml(): string {
  const rows = state.books.map((b) => {
    const sel = b.file === state.selectedBookFile;
    return `<button type="button" role="option" aria-selected="${sel}" class="dd-row${sel ? " is-current" : ""}" data-chooser-file="${escapeHtml(b.file)}">
      <span class="dd-row-label">${escapeHtml(b.bookName)}</span>
    </button>`;
  });
  return `<div class="dd-list" role="listbox" aria-label="Libros">${rows.join("")}</div>`;
}

function chaptersPanelHtml(file: string): string {
  const book = bookEntry(file);
  if (!book) return booksPanelHtml();
  const cells = book.chapters.map((n) => {
    const sel = file === state.selectedBookFile && n === state.selectedChapter;
    return `<button type="button" role="option" aria-selected="${sel}" class="dd-cell${sel ? " is-current" : ""}" data-chooser-file="${escapeHtml(file)}" data-chooser-chapter="${n}">${n}</button>`;
  });
  return `<div class="dd-chapters">
    <div class="dd-crumbs">
      <button type="button" class="dd-back" data-chooser-back="1">${icon("arrow_back")}<span>Libros</span></button>
      <span class="dd-crumb-name">${escapeHtml(book.bookName)}</span>
    </div>
    <div class="dd-grid" role="listbox" aria-label="Capítulos de ${escapeHtml(book.bookName)}">${cells.join("")}</div>
  </div>`;
}

function onChooserSelect(anchor: HTMLElement, e: MouseEvent): void {
  const target = e.target as Element;
  if (target.closest("[data-chooser-back]")) {
    void openBooksPanel(anchor);
    return;
  }
  const chapterBtn = target.closest("[data-chooser-chapter]");
  if (chapterBtn) {
    const chapter = parseInt(chapterBtn.getAttribute("data-chooser-chapter") || "", 10);
    const file = chapterBtn.getAttribute("data-chooser-file") || "";
    if (file && Number.isFinite(chapter)) {
      closeDropdown();
      void openInReading(file, chapter);
    }
    return;
  }
  const fileBtn = target.closest("[data-chooser-file]");
  if (fileBtn) {
    const file = fileBtn.getAttribute("data-chooser-file");
    if (file) openChaptersPanel(anchor, file);
  }
}

async function openBooksPanel(anchor: HTMLElement): Promise<void> {
  try {
    await ensureBooks();
  } catch {
    return;
  }
  openDropdown({
    anchor,
    title: "Elegir libro",
    body: booksPanelHtml(),
    onSelect: (e) => onChooserSelect(anchor, e),
  });
}

function openChaptersPanel(anchor: HTMLElement, file: string): void {
  const book = bookEntry(file);
  if (!book) {
    void openBooksPanel(anchor);
    return;
  }
  state.chooserBookName = book.bookName;
  openDropdown({
    anchor,
    title: state.chooserBookName,
    body: chaptersPanelHtml(file),
    onSelect: (e) => onChooserSelect(anchor, e),
  });
}

async function navigateToVerse(file: string, chapter: number, target: string | number | null): Promise<void> {
  await openInReading(file, chapter, target);
}
export function register(): void {
  registerView({ id: "lectura" });
  registerAction(
    "reading:open",
    (file: string, chapter: number, target: string | number | null = null) =>
      openInReading(file, chapter, target)
  );
  registerAction(
    "reading:goToChapter",
    (file: string, chapter: number, target: string | number | null = null) =>
      goToChapter(file, chapter, target)
  );
  registerAction("reading:navigate", (file: string, chapter: number, target: string | number | null) =>
    navigateToVerse(file, chapter, target)
  );
  registerAction("reading:load", () => cargarLectura());
  registerInit(initReading);
  on("versions:loaded", () => {
    const entry = state.selectedBookFile ? bookEntry(state.selectedBookFile) : undefined;
    if (entry && state.selectedChapter !== null) setReadingHeader(entry.bookName, state.selectedChapter);
  });
}
