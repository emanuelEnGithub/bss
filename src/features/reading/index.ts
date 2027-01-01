import { parseIndexReference } from "../../core/rv1909Loader.ts";
import { VersionUnavailableError } from "../../core/versionLoader.ts";
import { getBookIntro } from "../../core/bookIntros.ts";
import { renderMarkdown, renderIntroImages } from "../../core/markdown.ts";
import { loadCrossrefs, type Crossref } from "../../core/crossrefs.ts";
import { HL_COLORS, HL_COLOR_LABELS, colorForRange } from "../../core/highlights.ts";
import { loadHighlightRanges } from "../../core/highlightStore.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { icon } from "../../ui/icons.ts";
import { openPicker, type PickerSelection } from "./picker.ts";
import { openImmersive } from "./immersive.ts";
import { registerDetectorBridge } from "./detectorBridge.ts";
import { state, type Segment, LOAD_TIMEOUT_MS, VERSION_KEY } from "../../app/state.ts";
import {
  escapeHtml,
  withTimeout,
  byId,
  bookEntry,
  prevChapterRef,
  nextChapterRef,
  ensureBooks,
  ensureVersions,
  chapterKey,
  versionInfo,
  loadChapter,
  passageUnavailableMessage,
  resolveSegmentIdByNumber,
} from "../../app/data.ts";
import { getLastRead, saveLastRead, recordActivity } from "../../app/prefs.ts";
import { closeSheet, openSheetView } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import {
  hasAction,
  registerAction,
  registerInit,
  registerView,
  renderVerseToolbar,
  runAction,
} from "../../app/registry.ts";
import { emit, on } from "../../app/bus.ts";
import {
  ensureChapterMarksLoaded,
  getChapterMark,
  isChapterFavorite,
  isChapterMarksLoaded,
  isChapterRead,
  markChapterRead,
  onChapterMarksChanged,
  toggleChapterFavorite,
} from "../../core/chapterMarksStore.ts";
import { ensureReadingPlansLoaded, listTodayItems, togglePlanItem } from "../../core/readingPlanStore.ts";
import "./chapterActions.css";

// Swipe horizontal entre versiones: recorrido mínimo del gesto.
const SWIPE_MIN_PX = 60;
const SWIPE_MAX_PX = 80;

function verseHlControls(s: Segment): string {
  const ranges = loadHighlightRanges(state.currentVersionId, s.id);
  const active = colorForRange(ranges, { start: 0, end: s.text.length }, s.text.length);
  const dots = HL_COLORS.map(
    (c) =>
      `<button type="button" class="verse-hl-dot" data-verse-hl="${c}" data-segment-id="${s.id}" aria-pressed="${
        active === c
      }" aria-label="Resaltar versículo en ${escapeHtml(HL_COLOR_LABELS[c] || c)}" title="${escapeHtml(
        HL_COLOR_LABELS[c] || c
      )}" style="--hl:var(--hl-${c}, #facc15)"></button>`
  ).join("");
  return `<div class="verse-hl" role="group" aria-label="Resaltar versículo">${dots}<button type="button" class="verse-tool-btn verse-hl-remove" data-verse-hl-remove="1" data-segment-id="${
    s.id
  }" aria-label="Quitar resaltado" title="Quitar resaltado" ${active ? "" : "disabled"}>${icon("delete", {
    label: "Quitar resaltado",
  })}</button></div>`;
}

function buildVersesHtml(segments: Segment[]): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((s) => {
      const selected = s.id === state.selectedSegmentId;
      // Referencias e iconos flotan bajo el versículo seleccionado: no reservan espacio ni mueven el layout.
      const tools = selected
        ? `
        <div class="verse-float">
          <div class="verse-xrefs" data-xrefs-verse="${s.number}"></div>
          <div class="verse-actions">
            ${renderVerseToolbar(s.id)}
            ${verseHlControls(s)}
          </div>
        </div>`
        : "";
      return `
      <div class="verse ${selected ? "selected" : ""}" data-segment-id="${s.id}">
        <div class="verse-line">
          <span class="verse-number">${s.number}.</span>
          <p class="verse-text">${escapeHtml(s.text)}</p>
        </div>${tools}
      </div>`;
    })
    .join("");
}

/** Chip centrado de lectura: `<Versión corta> · <Libro> <Capítulo>`. */
function setReadingHeader(bookName: string, chapter: number | null): void {
  const sub = byId("read-subbar");
  if (!sub) return;
  const versionShort = versionInfo(state.currentVersionId)?.shortName || "RV1909";
  sub.textContent = chapter !== null ? `${versionShort} · ${bookName} ${chapter}` : `${versionShort} · ${bookName}`;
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

const CHAPTER_ACTION_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function formatChapterMarkDate(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${CHAPTER_ACTION_MONTHS[d.getMonth()]}`;
}

function ensureChapterActionsHost(): HTMLElement | null {
  const container = byId("verses-container");
  if (!container) return null;
  let host = byId("chapter-actions");
  if (!host) {
    host = document.createElement("div");
    host.id = "chapter-actions";
    host.className = "chapter-actions";
    host.hidden = true;
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", "Acciones del capítulo");
    host.addEventListener("click", onChapterActionsClick);
    container.insertAdjacentElement("afterend", host);
  }
  return host;
}

function buildChapterActionsHtml(versionId: string, bookFile: string, chapter: number): string {
  const read = isChapterRead(versionId, bookFile, chapter);
  const favorite = isChapterFavorite(versionId, bookFile, chapter);
  const mark = getChapterMark(versionId, bookFile, chapter);
  const readDate = read ? formatChapterMarkDate(mark?.readAt ?? null) : "";
  const readLabel = read ? "Leído" : "Marcar como leído";
  const readAria = read ? "Marcar capítulo como no leído" : "Marcar capítulo como leído";
  const favAria = favorite ? "Quitar capítulo de favoritos" : "Marcar capítulo como favorito";
  return `
    <button type="button" id="chapter-read-btn" class="chapter-action-btn chapter-read-btn${
      read ? " is-active" : ""
    }" data-chapter-mark="read" aria-pressed="${read}" aria-label="${escapeHtml(readAria)}" title="${escapeHtml(
      readAria
    )}">
      ${icon(read ? "check_circle_fill" : "check_circle", { size: 24 })}
      <span class="chapter-action-text">
        <span class="chapter-action-label">${readLabel}</span>
        ${readDate ? `<span class="chapter-action-meta">${escapeHtml(readDate)}</span>` : ""}
      </span>
    </button>
    <button type="button" id="chapter-fav-btn" class="chapter-action-btn chapter-fav-btn${
      favorite ? " is-active" : ""
    }" data-chapter-mark="favorite" aria-pressed="${favorite}" aria-label="${escapeHtml(
      favAria
    )}" title="${escapeHtml(favAria)}">
      ${icon(favorite ? "favorite" : "favorite_border", { size: 24 })}
      <span class="chapter-action-text">
        <span class="chapter-action-label">Favorito</span>
      </span>
    </button>`;
}

function renderChapterActions(bookName: string, chapter: number, versionId = state.currentVersionId): void {
  const host = ensureChapterActionsHost();
  const file = state.selectedBookFile;
  if (!host || !file) return;
  host.hidden = false;
  host.dataset.versionId = versionId;
  host.dataset.bookFile = file;
  host.dataset.chapter = String(chapter);
  host.innerHTML = buildChapterActionsHtml(versionId, file, chapter);
  if (!isChapterMarksLoaded()) {
    void ensureChapterMarksLoaded().then(() => {
      if (state.selectedBookFile === file && state.selectedChapter === chapter && state.currentVersionId === versionId) {
        renderChapterActions(bookName, chapter, versionId);
      }
    });
  }
}

function refreshChapterActions(): void {
  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  if (!file || chapter === null) return;
  const host = byId("chapter-actions");
  if (
    !host ||
    host.hidden ||
    host.dataset.versionId !== state.currentVersionId ||
    host.dataset.bookFile !== file ||
    host.dataset.chapter !== String(chapter)
  ) {
    return;
  }
  renderChapterActions(bookEntry(file)?.bookName || file, chapter, state.currentVersionId);
}

function clearChapterActions(): void {
  const host = byId("chapter-actions");
  if (!host) return;
  host.hidden = true;
  host.innerHTML = "";
}

async function completeTodayPlanReading(bookFile: string, chapter: number): Promise<void> {
  if (!hasAction("plans:open")) return;
  try {
    await ensureReadingPlansLoaded();
    const matches = listTodayItems().filter(
      (item) => item.bookFile === bookFile && item.chapter === chapter && item.status === "pending"
    );
    for (const item of matches) await togglePlanItem(item.id, true);
  } catch {
    // La marca del capítulo ya quedó guardada; el plan no bloquea la lectura.
  }
}

function onChapterActionsClick(e: Event): void {
  const target = e.target as Element | null;
  const readBtn = target?.closest?.("#chapter-read-btn");
  const favBtn = target?.closest?.("#chapter-fav-btn");
  if (!readBtn && !favBtn) return;
  e.preventDefault();
  e.stopPropagation();
  const file = state.selectedBookFile;
  const chapter = state.selectedChapter;
  if (!file || chapter === null) return;
  const versionId = state.currentVersionId;
  const bookName = bookEntry(file)?.bookName;
  if (readBtn) {
    const nextRead = !isChapterRead(versionId, file, chapter);
    void markChapterRead(versionId, file, chapter, nextRead, bookName)
      .then(() => {
        if (nextRead) void completeTodayPlanReading(file, chapter);
      })
      .catch(() => {});
  } else if (favBtn) {
    void toggleChapterFavorite(versionId, file, chapter, bookName).catch(() => {});
  }
}

function renderChapter(
  bookName: string,
  chapter: number,
  segments: Segment[],
  introHtml = "",
  versionId = state.currentVersionId
): void {
  const container = byId("verses-container");
  if (!container) return;
  setReadingHeader(bookName, chapter);
  renderIntroSlot(introHtml);
  container.innerHTML = buildVersesHtml(segments);
  renderChapterActions(bookName, chapter, versionId);
  void applySelectedCrossrefs();
}

async function cargarLectura(): Promise<void> {
  const container = byId("verses-container");
  if (container) container.innerHTML = skeletonHtml("reading");
  clearChapterActions();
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
  clearChapterActions();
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
  closeReadingToolsMenu();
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
  clearChapterActions();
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
    renderChapter(entry.bookName, chapter, segments, introHtml, versionAtStart);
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
        },
        { size: "compact" }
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

function revealSelectedVerseTools(): void {
  const canvas = byId("reading-canvas");
  const floatEl = document.querySelector<HTMLElement>("#verses-container .verse.selected .verse-float");
  if (!canvas || !floatEl) return;
  const canvasRect = canvas.getBoundingClientRect();
  const dock = document.querySelector<HTMLElement>(".read-dock")?.getBoundingClientRect();
  const limit = Math.min(canvasRect.bottom, dock ? dock.top : canvasRect.bottom) - 8;
  const fr = floatEl.getBoundingClientRect();
  if (fr.bottom > limit) canvas.scrollTop += fr.bottom - limit;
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
  requestAnimationFrame(revealSelectedVerseTools);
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
  box.innerHTML = `<button type="button" class="xref-toggle" data-action="xref-toggle" aria-expanded="false" title="Referencias">Referencias (${refs.length}) ${icon(
    "expand_more"
  )}</button>
    <div class="xref-list" hidden>${refs
      .map(
        (r) =>
          `<button type="button" class="xref-pill" data-action="xref-link" data-file="${escapeHtml(r.bookFile)}" data-chapter="${r.chapter}" data-verse="${r.verse}">${escapeHtml(r.label)}</button>`
      )
      .join("")}</div>`;
  requestAnimationFrame(revealSelectedVerseTools);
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
      xrefToggle.innerHTML = `Referencias (${list.children.length}) ${icon(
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
  if ((e.target as Element).closest(".verse-float")) return;
  const verseEl = (e.target as Element).closest("[data-segment-id]");
  if (!verseEl) return;
  // No re-renderizar si el usuario está seleccionando texto: destruiría la selección.
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) return;
  const id = verseEl.getAttribute("data-segment-id");
  if (id) toggleSegment(id);
}

/* ---------- Menú flotante de herramientas del lector ---------- */

function toolsMenuEl(): HTMLElement | null {
  return byId("read-tools-menu");
}

function onToolsMenuOutside(e: Event): void {
  const target = e.target as Element | null;
  if (!target) return;
  if (target.closest("#read-tools-menu") || target.closest("#dock-menu")) return;
  closeReadingToolsMenu();
}

function onToolsMenuKey(e: KeyboardEvent): void {
  if (e.key === "Escape") closeReadingToolsMenu();
}

function closeReadingToolsMenu(): void {
  const menu = toolsMenuEl();
  if (!menu || menu.hidden) return;
  menu.hidden = true;
  byId("dock-menu")?.setAttribute("aria-expanded", "false");
  document.removeEventListener("pointerdown", onToolsMenuOutside, true);
  document.removeEventListener("keydown", onToolsMenuKey, true);
}

function openReadingToolsMenu(): void {
  const menu = toolsMenuEl();
  if (!menu) return;
  menu.hidden = false;
  byId("dock-menu")?.setAttribute("aria-expanded", "true");
  document.addEventListener("pointerdown", onToolsMenuOutside, true);
  document.addEventListener("keydown", onToolsMenuKey, true);
}

function toggleReadingToolsMenu(): void {
  const menu = toolsMenuEl();
  if (!menu) return;
  if (menu.hidden) openReadingToolsMenu();
  else closeReadingToolsMenu();
}

function onReadingToolsMenuClick(e: Event): void {
  const btn = (e.target as Element).closest<HTMLElement>("[data-read-tool]");
  if (!btn) return;
  const tool = btn.getAttribute("data-read-tool");
  closeReadingToolsMenu();
  if (tool === "notas") {
    if (hasAction("vault:open")) runAction("vault:open");
  } else if (tool === "diccionario") {
    if (hasAction("dictionary:open")) runAction("dictionary:open");
  }
}

function preloadReadingData(): void {
  void ensureBooks()
    .then((books) => {
      if (state.chapterCache.size > 0) return;
      const last = getLastRead();
      const target =
        last && bookEntry(last.file)
          ? { file: last.file, chapter: last.chapter }
          : books[0]
            ? { file: books[0].file, chapter: books[0].chapters[0] }
            : null;
      if (target) void loadChapter(target.file, target.chapter).catch(() => {});
    })
    .catch(() => {});
}

function initReading(): void {
  void ensureChapterMarksLoaded();
  preloadReadingData();
  byId("read-home-btn")?.addEventListener("click", () => showView("home"));
  byId("read-search-btn")?.addEventListener("click", () => runAction("search:open", state.currentView));

  byId("verses-container")?.addEventListener("click", onVersesClick);
  initChapterSwipe();

  byId("dock-menu")?.addEventListener("click", () => toggleReadingToolsMenu());
  byId("read-tools-menu")?.addEventListener("click", onReadingToolsMenuClick);
  on("view:changed", () => closeReadingToolsMenu());
  byId("dock-selector")?.addEventListener("click", () => openReadingPicker());
  byId("dock-immersive")?.addEventListener("click", () => runAction("reading:immersive"));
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

/* ---------- Selector central Versión → Libro → Capítulo ---------- */

function openReadingPicker(): void {
  void openPicker({
    onConfirm: (selection) => {
      void applyPickerSelection(selection);
    },
  });
}

/** Aplica la selección confirmada del selector: navega una sola vez y solo si algo cambió. */
async function applyPickerSelection(selection: PickerSelection): Promise<void> {
  const entry = bookEntry(selection.bookFile);
  if (!entry || !entry.chapters.includes(selection.chapter)) return;
  if (state.versions.length > 0 && !state.versions.some((v) => v.id === selection.versionId)) return;
  const versionChanged = selection.versionId !== state.currentVersionId;
  const passageChanged =
    selection.bookFile !== state.selectedBookFile || selection.chapter !== state.selectedChapter;
  if (!versionChanged && !passageChanged) return;

  let targetVerse: number | null = null;
  if (versionChanged && !passageChanged && state.selectedSegmentId && state.selectedBookFile && state.selectedChapter !== null) {
    const segs = state.chapterCache.get(chapterKey(state.selectedBookFile, state.selectedChapter, state.currentVersionId));
    targetVerse = segs?.find((s) => s.id === state.selectedSegmentId)?.number ?? null;
  }
  if (versionChanged) {
    state.currentVersionId = selection.versionId;
    emit("version:changed", { id: selection.versionId });
    try {
      localStorage.setItem(VERSION_KEY, selection.versionId);
    } catch {}
    state.selectedSegmentId = null;
  }
  const canvas = byId("reading-canvas");
  const keepScroll = !passageChanged && canvas ? canvas.scrollTop : null;
  await openInReading(selection.bookFile, selection.chapter, targetVerse);
  if (keepScroll !== null && targetVerse === null && canvas && state.currentVersionId === selection.versionId) {
    canvas.scrollTop = keepScroll;
  }
}

/** Swipe horizontal en el área de lectura: izquierda = siguiente, derecha = anterior (capítulo/libro). */
function initChapterSwipe(): void {
  const canvas = byId("reading-canvas");
  if (!canvas) return;
  let startX = 0;
  let startY = 0;
  let tracking = false;

  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) {
        tracking = false;
        return;
      }
      // Las herramientas del versículo tienen su propio gesto horizontal: no cambian de capítulo.
      if ((e.target as Element | null)?.closest?.(".verse-actions")) {
        tracking = false;
        return;
      }
      tracking = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    },
    { passive: true }
  );

  canvas.addEventListener(
    "touchend",
    (e) => {
      if (!tracking) return;
      tracking = false;
      // La selección custom de texto tiene su propio arrastre: no cambia de capítulo.
      if (document.documentElement.classList.contains("hl-selecting")) return;
      const touch = e.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const distance = Math.abs(dx);
      // Umbral horizontal de 60 px y predominio horizontal: el scroll vertical no se toca.
      if (distance < SWIPE_MIN_PX || distance < Math.abs(dy) * 1.5 || Math.abs(dy) > SWIPE_MAX_PX) return;
      const target = dx < 0 ? state.navNext : state.navPrev;
      if (target) void goToChapter(target.file, target.chapter);
    },
    { passive: true }
  );

  canvas.addEventListener("touchcancel", () => {
    tracking = false;
  });
}

async function navigateToVerse(file: string, chapter: number, target: string | number | null): Promise<void> {
  await openInReading(file, chapter, target);
}
export function register(): void {
  registerView({
    id: "lectura",
    onShow: () => {
      void ensureVersions().catch(() => {});
    },
  });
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
  // Navegación desde el buscador con la versión del resultado (reutiliza goToChapter).
  registerAction(
    "reading:openVersion",
    async (file: string, chapter: number, target: string | number | null, versionId?: string) => {
      if (versionId && versionId !== state.currentVersionId) {
        state.currentVersionId = versionId;
        emit("version:changed", { id: versionId });
        try {
          localStorage.setItem(VERSION_KEY, versionId);
        } catch {}
        state.selectedSegmentId = null;
      }
      await navigateToVerse(file, chapter, target);
    }
  );
  registerAction("reading:load", () => cargarLectura());
  registerAction("reading:immersive", () => openImmersive({ goToChapter }));
  registerDetectorBridge();
  registerInit(initReading);
  onChapterMarksChanged((change) => {
    emit("chaptermarks:changed", change);
    refreshChapterActions();
  });
  on("versions:loaded", () => {
    const entry = state.selectedBookFile ? bookEntry(state.selectedBookFile) : undefined;
    if (entry && state.selectedChapter !== null) setReadingHeader(entry.bookName, state.selectedChapter);
  });
}
