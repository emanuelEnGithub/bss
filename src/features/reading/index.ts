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
import {
  clonePanelState,
  createBottomPanelState,
  createPanelState,
  createSplitState,
  pickAlternateVersionId,
  preservedPanelOnClose,
  swapPanelStates,
  type PanelId,
  type PanelReadingState,
  type SplitReadingState,
} from "./panelState.ts";
import { openSplitShell, type SplitShell } from "./split.ts";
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

interface ReadingPanel {
  id: PanelId;
  state: PanelReadingState;
  canvas: HTMLElement;
  container: HTMLElement;
  panelEl: HTMLElement | null;
  refEl: HTMLElement | null;
}

interface NavigateOptions {
  target?: string | number | null;
  preserveScroll?: boolean;
  preserveSelection?: boolean;
}

let split: SplitReadingState = createSplitState();
let splitShell: SplitShell | null = null;
let panelTop: ReadingPanel | null = null;
let panelBottom: ReadingPanel | null = null;
const introHtmlCache = new Map<string, string>();

function verseHlControls(s: Segment, versionId: string): string {
  const ranges = loadHighlightRanges(versionId, s.id);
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

function buildVersesHtml(segments: Segment[], panelState: PanelReadingState): string {
  return segments
    .slice()
    .sort((a, b) => a.number - b.number)
    .map((s) => {
      const selected = s.id === panelState.selectedSegmentId;
      // Referencias e iconos flotan bajo el versículo seleccionado: no reservan espacio ni mueven el layout.
      const tools = selected
        ? `
        <div class="verse-float">
          <div class="verse-xrefs" data-xrefs-verse="${s.number}"></div>
          <div class="verse-actions">
            ${renderVerseToolbar(s.id)}
            ${verseHlControls(s, panelState.versionId)}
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

function isCurrentPanel(panel: ReadingPanel): boolean {
  if (panel === panelTop) return true;
  return split.active && panel === panelBottom;
}

function isPanelActive(panel: ReadingPanel): boolean {
  if (!isCurrentPanel(panel)) return false;
  if (!split.active) return panel === panelTop;
  return split.activePanel === panel.id;
}

function activePanel(): ReadingPanel | null {
  ensurePanels();
  if (split.active && panelBottom && split.activePanel === "bottom") return panelBottom;
  return panelTop;
}

function panelRefText(panel: ReadingPanel): string {
  const st = panel.state;
  const versionShort = versionInfo(st.versionId)?.shortName || "RV1909";
  const entry = st.bookFile ? bookEntry(st.bookFile) : undefined;
  if (!entry) return versionShort;
  return st.chapter !== null ? `${versionShort} · ${entry.bookName} ${st.chapter}` : `${versionShort} · ${entry.bookName}`;
}

function updatePanelHeader(panel: ReadingPanel): void {
  const text = panelRefText(panel);
  if (panel.refEl) panel.refEl.textContent = text;
  if (isPanelActive(panel) && (panel.refEl || panel.state.bookFile)) {
    const sub = byId("read-subbar");
    if (sub) sub.textContent = text;
  }
}

function syncGlobalFromPanel(panel: ReadingPanel): void {
  const st = panel.state;
  state.currentVersionId = st.versionId;
  state.selectedBookFile = st.bookFile;
  state.selectedChapter = st.chapter;
  state.selectedSegmentId = st.selectedSegmentId;
  state.navPrev = st.navPrev;
  state.navNext = st.navNext;
}

function refreshDockContext(): void {
  const panel = activePanel();
  if (!panel) return;
  const st = panel.state;
  const sub = byId("read-subbar");
  if (sub && (st.bookFile || (split.active && panel.refEl))) sub.textContent = panelRefText(panel);
  const prevBtn = byId<HTMLButtonElement>("dock-prev");
  const nextBtn = byId<HTMLButtonElement>("dock-next");
  if (prevBtn) prevBtn.disabled = !st.navPrev;
  if (nextBtn) nextBtn.disabled = !st.navNext;
  state.navPrev = st.navPrev;
  state.navNext = st.navNext;
  const splitBtn = document.querySelector<HTMLElement>('#read-tools-menu [data-read-tool="lectura-dividida"]');
  if (splitBtn) {
    splitBtn.hidden = split.active;
    splitBtn.setAttribute("aria-pressed", String(split.active));
    splitBtn.classList.toggle("is-active", split.active);
    splitBtn.setAttribute(
      "title",
      split.active ? "Lectura dividida activa (ciérrala desde la barra divisoria)" : "Lectura dividida"
    );
  }
}

function emitActivePanelLoaded(panel: ReadingPanel): void {
  if (!isPanelActive(panel)) return;
  const st = panel.state;
  if (st.bookFile && st.chapter !== null && !st.loading && !st.error) {
    emit("chapter:loaded", {
      file: st.bookFile,
      chapter: st.chapter,
      versionId: st.versionId,
      panelId: panel.id,
    });
    emit("verse:selected", { segmentId: st.selectedSegmentId });
  }
}

function introButtonHtml(file: string, bookName: string): string {
  return `<div class="chapter-intro-row"><button type="button" class="chip chapter-intro-btn" data-action="chapter-intro" data-intro-file="${escapeHtml(
    file
  )}">Introducción a ${escapeHtml(bookName)}</button></div>`;
}

function renderIntroSlot(panel: ReadingPanel, html: string): void {
  let slot = panel.canvas.querySelector<HTMLElement>(".chapter-intro-slot");
  if (!slot) {
    slot = document.createElement("div");
    slot.className = "chapter-intro-slot";
    slot.id = panel.id === "top" ? "chapter-intro-slot" : "chapter-intro-slot-bottom";
    slot.addEventListener("click", (e) => onVersesClick(panel, e));
    panel.canvas.insertBefore(slot, panel.container);
  }
  slot.innerHTML = html;
  slot.hidden = !html;
}

const CHAPTER_ACTION_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function formatChapterMarkDate(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${CHAPTER_ACTION_MONTHS[d.getMonth()]}`;
}

function ensureChapterActionsHost(panel: ReadingPanel): HTMLElement | null {
  let host = panel.canvas.querySelector<HTMLElement>(".chapter-actions");
  if (!host) {
    host = document.createElement("div");
    host.id = panel.id === "top" ? "chapter-actions" : "chapter-actions-bottom";
    host.className = "chapter-actions";
    host.hidden = true;
    host.setAttribute("role", "group");
    host.setAttribute("aria-label", "Acciones del capítulo");
    host.addEventListener("click", (e) => onChapterActionsClick(panel, e));
    panel.container.insertAdjacentElement("afterend", host);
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

function renderChapterActions(
  panel: ReadingPanel,
  bookName: string,
  chapter: number,
  versionId = panel.state.versionId
): void {
  const host = ensureChapterActionsHost(panel);
  const st = panel.state;
  const file = st.bookFile;
  if (!host || !file) return;
  host.hidden = false;
  host.dataset.versionId = versionId;
  host.dataset.bookFile = file;
  host.dataset.chapter = String(chapter);
  host.innerHTML = buildChapterActionsHtml(versionId, file, chapter);
  if (!isChapterMarksLoaded()) {
    void ensureChapterMarksLoaded().then(() => {
      if (panel.state === st && st.bookFile === file && st.chapter === chapter && st.versionId === versionId) {
        renderChapterActions(panel, bookName, chapter, versionId);
      }
    });
  }
}

function refreshChapterActions(panel: ReadingPanel): void {
  const st = panel.state;
  const file = st.bookFile;
  const chapter = st.chapter;
  if (!file || chapter === null) return;
  const host = panel.canvas.querySelector<HTMLElement>(".chapter-actions");
  if (
    !host ||
    host.hidden ||
    host.dataset.versionId !== st.versionId ||
    host.dataset.bookFile !== file ||
    host.dataset.chapter !== String(chapter)
  ) {
    return;
  }
  renderChapterActions(panel, bookEntry(file)?.bookName || file, chapter, st.versionId);
}

function clearChapterActions(panel: ReadingPanel): void {
  const host = panel.canvas.querySelector<HTMLElement>(".chapter-actions");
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

function onChapterActionsClick(panel: ReadingPanel, e: Event): void {
  const target = e.target as Element | null;
  const readBtn = target?.closest?.("#chapter-read-btn");
  const favBtn = target?.closest?.("#chapter-fav-btn");
  if (!readBtn && !favBtn) return;
  e.preventDefault();
  e.stopPropagation();
  if (split.active && split.activePanel !== panel.id) activatePanel(panel.id);
  const st = panel.state;
  const file = st.bookFile;
  const chapter = st.chapter;
  if (!file || chapter === null) return;
  const versionId = st.versionId;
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
  panel: ReadingPanel,
  bookName: string,
  chapter: number,
  segments: Segment[],
  introHtml = "",
  versionId = panel.state.versionId
): void {
  panel.container.dataset.versionId = versionId;
  panel.container.dataset.bookFile = panel.state.bookFile || "";
  panel.container.dataset.chapter = String(chapter);
  updatePanelHeader(panel);
  renderIntroSlot(panel, introHtml);
  panel.container.innerHTML = buildVersesHtml(segments, panel.state);
  renderChapterActions(panel, bookName, chapter, versionId);
  void applySelectedCrossrefs(panel);
}

function renderReadingError(panel: ReadingPanel, message: string): void {
  panel.state.loading = false;
  panel.state.error = message;
  const container = panel.container;
  clearChapterActions(panel);
  renderIntroSlot(panel, "");
  container.innerHTML = `<div class="reading-error">
    <p>${escapeHtml(message)}</p>
    <button class="m3-btn btn-tonal" data-action="retry-reading">Reintentar</button>
  </div>`;
  container.querySelector('[data-action="retry-reading"]')?.addEventListener("click", () => {
    const st = panel.state;
    if (st.bookFile && st.chapter !== null) {
      void navigatePanel(panel, st.bookFile, st.chapter);
    } else if (!split.active && panel === panelTop) {
      void cargarLectura();
    }
  });
}

function isCurrentPanelLoad(
  panel: ReadingPanel,
  st: PanelReadingState,
  seq: number,
  file: string,
  chapter: number,
  versionAtStart: string
): boolean {
  return (
    isCurrentPanel(panel) &&
    panel.state === st &&
    st.loadSeq === seq &&
    st.bookFile === file &&
    st.chapter === chapter &&
    st.versionId === versionAtStart
  );
}

async function loadIntroForPanel(panel: ReadingPanel, st: PanelReadingState, seq: number): Promise<void> {
  const file = st.bookFile;
  if (!file) return;
  const intro = await getBookIntro(file).catch(() => null);
  if (!intro) return;
  if (!isCurrentPanel(panel) || panel.state !== st || st.loadSeq !== seq || st.bookFile !== file) return;
  const html = introButtonHtml(file, bookEntry(file)?.bookName || file);
  introHtmlCache.set(`${file}:1`, html);
  renderIntroSlot(panel, html);
}

async function navigatePanel(
  panel: ReadingPanel,
  file: string,
  chapter: number,
  opts: NavigateOptions = {}
): Promise<void> {
  const entry = bookEntry(file);
  if (!entry || !isCurrentPanel(panel)) return;
  const st = panel.state;
  const activeNow = isPanelActive(panel);
  if (activeNow) closeReadingToolsMenu();
  const seq = ++st.loadSeq;
  const versionAtStart = st.versionId;
  const target = opts.target ?? null;
  const preserveScroll = !!opts.preserveScroll;
  const preserveSelection = !!opts.preserveSelection;
  const keepScroll = preserveScroll ? st.scrollTop : 0;

  st.bookFile = file;
  st.chapter = chapter;
  st.loading = true;
  st.error = null;
  st.navPrev = null;
  st.navNext = null;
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
  if (!preserveSelection) st.selectedSegmentId = targetIdHint;
  if (!preserveScroll) st.scrollTop = 0;

  updatePanelHeader(panel);
  if (activeNow) {
    syncGlobalFromPanel(panel);
    refreshDockContext();
  }
  renderIntroSlot(panel, "");
  clearChapterActions(panel);
  panel.container.innerHTML = skeletonHtml("reading");
  if (!preserveScroll) panel.canvas.scrollTo({ top: 0 });

  try {
    const segments = await withTimeout(loadChapter(file, chapter, versionAtStart), LOAD_TIMEOUT_MS);
    // Si el usuario navegó a otro capítulo, cambió de versión o intercambió paneles, descartar.
    if (!isCurrentPanelLoad(panel, st, seq, file, chapter, versionAtStart)) return;

    const intro = chapter === 1 ? await getBookIntro(file).catch(() => null) : null;
    if (!isCurrentPanelLoad(panel, st, seq, file, chapter, versionAtStart)) return;
    const introHtml = intro ? introButtonHtml(file, entry.bookName) : "";
    if (chapter === 1 && intro) introHtmlCache.set(`${file}:1`, introHtml);

    let resolvedSegmentId: string | null = null;
    if (preserveSelection) {
      resolvedSegmentId =
        st.selectedSegmentId && segments.some((s) => s.id === st.selectedSegmentId) ? st.selectedSegmentId : null;
    } else {
      if (targetIdHint) {
        const byIdHint = segments.find((s) => s.id === targetIdHint);
        if (byIdHint) resolvedSegmentId = byIdHint.id;
      }
      if (!resolvedSegmentId && targetVerse !== null) {
        // El id cambia entre versiones (BES, RV1865, Oso, VBL, BLM): se resuelve por número.
        resolvedSegmentId = await resolveSegmentIdByNumber(file, chapter, targetVerse, versionAtStart);
      }
      if (!isCurrentPanelLoad(panel, st, seq, file, chapter, versionAtStart)) return;
    }
    st.selectedSegmentId = resolvedSegmentId;
    st.loading = false;
    st.error = null;
    const prev = prevChapterRef(file, chapter);
    const next = nextChapterRef(file, chapter);
    st.navPrev = prev;
    st.navNext = next;
    renderChapter(panel, entry.bookName, chapter, segments, introHtml, versionAtStart);

    if (isPanelActive(panel)) {
      syncGlobalFromPanel(panel);
      refreshDockContext();
      emit("chapter:loaded", { file, chapter, versionId: versionAtStart, panelId: panel.id });
      emit("verse:selected", { segmentId: st.selectedSegmentId });
      saveLastRead(file, chapter, entry.bookName);
      recordActivity();

      // Prefetch silencioso del capítulo siguiente.
      if (next) {
        const key = chapterKey(next.file, next.chapter, versionAtStart);
        if (!state.chapterCache.has(key)) {
          loadChapter(next.file, next.chapter, versionAtStart).catch(() => {});
        }
      }

      if (!preserveSelection && targetVerse !== null && !resolvedSegmentId) {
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
    }
    emit("verses:rendered", { panelId: panel.id });

    if (preserveScroll) {
      panel.canvas.scrollTop = keepScroll;
      st.scrollTop = panel.canvas.scrollTop;
    } else {
      panel.canvas.scrollTop = 0;
      st.scrollTop = 0;
      if (resolvedSegmentId) {
        requestAnimationFrame(() => {
          if (!isCurrentPanel(panel) || panel.state !== st) return;
          const el = panel.container.querySelector(`[data-segment-id="${resolvedSegmentId}"]`);
          el?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    }
  } catch (err) {
    console.error(err);
    if (!isCurrentPanelLoad(panel, st, seq, file, chapter, versionAtStart)) return;
    st.loading = false;
    st.error = err instanceof VersionUnavailableError ? err.message : "No se pudo cargar el capítulo.";
    st.navPrev = null;
    st.navNext = null;
    renderReadingError(panel, st.error);
    if (isPanelActive(panel)) {
      syncGlobalFromPanel(panel);
      refreshDockContext();
    }
    emit("verses:rendered", { panelId: panel.id });
  }
}

/** Re-pinta un panel desde su estado (tras intercambio o al transferir el panel activo). */
function restorePanelView(panel: ReadingPanel): void {
  const st = panel.state;
  const seq = ++st.loadSeq;
  updatePanelHeader(panel);
  if (!st.bookFile || st.chapter === null) {
    renderReadingError(panel, st.error || "No hay un capítulo seleccionado.");
    return;
  }
  const entry = bookEntry(st.bookFile);
  if (!entry) {
    renderReadingError(panel, "No se encontró el libro.");
    return;
  }
  const cached = state.chapterCache.get(chapterKey(st.bookFile, st.chapter, st.versionId));
  if (cached) {
    st.loading = false;
    st.error = null;
    st.navPrev = prevChapterRef(st.bookFile, st.chapter);
    st.navNext = nextChapterRef(st.bookFile, st.chapter);
    const introHtml = st.chapter === 1 ? introHtmlCache.get(`${st.bookFile}:1`) ?? "" : "";
    renderChapter(panel, entry.bookName, st.chapter, cached, introHtml, st.versionId);
    panel.canvas.scrollTop = st.scrollTop;
    st.scrollTop = panel.canvas.scrollTop;
    emit("verses:rendered", { panelId: panel.id });
    if (st.chapter === 1 && !introHtml) void loadIntroForPanel(panel, st, seq);
    return;
  }
  void navigatePanel(panel, st.bookFile, st.chapter, { preserveScroll: true, preserveSelection: true });
}

function renderPreservedInPrimary(panel: ReadingPanel): void {
  const st = panel.state;
  if (!st.bookFile || st.chapter === null) {
    updatePanelHeader(panel);
    syncGlobalFromPanel(panel);
    refreshDockContext();
    renderReadingError(panel, st.error || "No hay un capítulo seleccionado.");
    return;
  }
  const entry = bookEntry(st.bookFile);
  if (!entry) {
    updatePanelHeader(panel);
    syncGlobalFromPanel(panel);
    refreshDockContext();
    renderReadingError(panel, "No se encontró el libro.");
    return;
  }
  const cached = state.chapterCache.get(chapterKey(st.bookFile, st.chapter, st.versionId));
  if (cached) {
    st.loading = false;
    st.error = null;
    st.navPrev = prevChapterRef(st.bookFile, st.chapter);
    st.navNext = nextChapterRef(st.bookFile, st.chapter);
    const introHtml = st.chapter === 1 ? introHtmlCache.get(`${st.bookFile}:1`) ?? "" : "";
    renderChapter(panel, entry.bookName, st.chapter, cached, introHtml, st.versionId);
    panel.canvas.scrollTop = st.scrollTop;
    st.scrollTop = panel.canvas.scrollTop;
    syncGlobalFromPanel(panel);
    refreshDockContext();
    emitActivePanelLoaded(panel);
    emit("verses:rendered", { panelId: panel.id });
    if (st.chapter === 1 && !introHtml) void loadIntroForPanel(panel, st, st.loadSeq);
    return;
  }
  if (st.error && !st.loading) {
    updatePanelHeader(panel);
    syncGlobalFromPanel(panel);
    refreshDockContext();
    renderReadingError(panel, st.error);
    return;
  }
  void navigatePanel(panel, st.bookFile, st.chapter, { preserveScroll: true, preserveSelection: true });
}

async function cargarLectura(): Promise<void> {
  ensurePanels();
  if (!panelTop) return;
  if (split.active) {
    const p = activePanel();
    if (p && p.state.bookFile && p.state.chapter !== null) return;
  }
  panelTop.container.innerHTML = skeletonHtml("reading");
  clearChapterActions(panelTop);
  try {
    await ensureBooks();
    const genesis = state.books.find((b) => b.file === "01") || state.books[0];
    if (!genesis) throw new Error("No se encontraron libros en el índice");
    await navigatePanel(panelTop, genesis.file, genesis.chapters[0]);
  } catch (err) {
    console.error(err);
    renderReadingError(panelTop, "No se pudo cargar el índice.");
  }
}

async function openInReading(file: string, chapter: number, target: string | number | null = null): Promise<void> {
  ensurePanels();
  showView("lectura");
  state.lecturaCargada = true;
  try {
    await ensureBooks();
    const panel = activePanel();
    if (!panel) return;
    if (!bookEntry(file)) {
      renderReadingError(panel, "No se encontró el libro.");
      return;
    }
    await navigatePanel(panel, file, chapter, { target });
  } catch (err) {
    console.error(err);
    const panel = activePanel();
    if (panel) renderReadingError(panel, "No se pudo abrir el capítulo.");
  }
}

async function navigateActivePanel(
  file: string,
  chapter: number,
  target: string | number | null = null
): Promise<void> {
  ensurePanels();
  const panel = activePanel();
  if (!panel) return;
  await navigatePanel(panel, file, chapter, { target });
}

async function goToChapter(
  file: string,
  chapter: number,
  target: string | number | null = null
): Promise<void> {
  await navigateActivePanel(file, chapter, target);
}

function revealSelectedVerseTools(panel: ReadingPanel): void {
  const floatEl = panel.container.querySelector<HTMLElement>(".verse.selected .verse-float");
  if (!floatEl) return;
  const canvasRect = panel.canvas.getBoundingClientRect();
  const dock = document.querySelector<HTMLElement>(".read-dock")?.getBoundingClientRect();
  const limit = Math.min(canvasRect.bottom, dock ? dock.top : canvasRect.bottom) - 8;
  const fr = floatEl.getBoundingClientRect();
  if (fr.bottom > limit) panel.canvas.scrollTop += fr.bottom - limit;
}

function toggleSegment(panel: ReadingPanel, id: string): void {
  const st = panel.state;
  st.selectedSegmentId = st.selectedSegmentId === id ? null : id;
  const active = isPanelActive(panel);
  if (active) {
    syncGlobalFromPanel(panel);
    emit("verse:selected", { segmentId: st.selectedSegmentId });
  }
  const file = st.bookFile;
  const chapter = st.chapter;
  if (!file || chapter === null) return;
  const segments = state.chapterCache.get(chapterKey(file, chapter, st.versionId));
  if (!segments) return;
  panel.container.innerHTML = buildVersesHtml(segments, st);
  void applySelectedCrossrefs(panel);
  if (!active) emit("verses:rendered", { panelId: panel.id });
  requestAnimationFrame(() => revealSelectedVerseTools(panel));
}

async function applySelectedCrossrefs(panel: ReadingPanel): Promise<void> {
  const st = panel.state;
  const file = st.bookFile;
  const chapter = st.chapter;
  const segId = st.selectedSegmentId;
  if (!file || chapter === null || !segId) return;
  const seg = state.chapterCache.get(chapterKey(file, chapter, st.versionId))?.find((s) => s.id === segId);
  if (!seg) return;
  let refs: Crossref[] = [];
  try {
    const map = await loadCrossrefs(file, chapter);
    refs = map[String(seg.number)] || [];
  } catch {
    return;
  }
  if (!isCurrentPanel(panel) || panel.state !== st || st.bookFile !== file || st.chapter !== chapter || st.selectedSegmentId !== segId) {
    return;
  }
  if (!refs.length) return;
  const box = panel.container.querySelector(".verse.selected .verse-xrefs") as HTMLElement | null;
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
  requestAnimationFrame(() => revealSelectedVerseTools(panel));
}

function onVersesClick(panel: ReadingPanel, e: Event): void {
  if (!isCurrentPanel(panel)) return;
  if (split.active && split.activePanel !== panel.id) activatePanel(panel.id);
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
    const file = introBtn.getAttribute("data-intro-file") || panel.state.bookFile || "";
    if (file) void openBookIntroSheet(file);
    return;
  }
  // Los controles de resaltado de versículo los gestiona la feature de resaltados.
  if ((e.target as Element).closest(".verse-hl")) return;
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
  if (id) toggleSegment(panel, id);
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
  } else if (tool === "lectura-dividida") {
    // La única salida voluntaria del modo dividido es «Cerrar lectura dividida».
    if (split.active) return;
    void openSplitReading();
  }
}

/* ---------- Lectura dividida ---------- */

function bindPanelEvents(panel: ReadingPanel): void {
  panel.container.addEventListener("click", (e) => onVersesClick(panel, e));
  panel.canvas.addEventListener(
    "scroll",
    () => {
      panel.state.scrollTop = panel.canvas.scrollTop;
    },
    { passive: true }
  );
  initChapterSwipe(panel);
}

function ensurePanels(): void {
  if (panelTop) return;
  const canvas = byId("reading-canvas");
  const container = byId("verses-container");
  if (!canvas || !container) return;
  container.classList.add("verses-container");
  const initialState = createPanelState({
    versionId: state.currentVersionId,
    bookFile: state.selectedBookFile,
    chapter: state.selectedChapter,
    selectedSegmentId: state.selectedSegmentId,
    scrollTop: canvas.scrollTop,
    navPrev: state.navPrev,
    navNext: state.navNext,
  });
  split = createSplitState({
    versionId: initialState.versionId,
    bookFile: initialState.bookFile,
    chapter: initialState.chapter,
    selectedSegmentId: initialState.selectedSegmentId,
    scrollTop: initialState.scrollTop,
    navPrev: initialState.navPrev,
    navNext: initialState.navNext,
  });
  panelTop = {
    id: "top",
    state: split.panels.top,
    canvas,
    container,
    panelEl: null,
    refEl: null,
  };
  bindPanelEvents(panelTop);
}

function ensureBottomPanel(): ReadingPanel | null {
  if (!splitShell) return null;
  if (panelBottom) return panelBottom;
  const container = splitShell.bottomContainer;
  container.classList.add("verses-container");
  const panel: ReadingPanel = {
    id: "bottom",
    state: split.panels.bottom,
    canvas: splitShell.bottomCanvas,
    container,
    panelEl: splitShell.bottomPanel,
    refEl: splitShell.bottomRef,
  };
  panelBottom = panel;
  bindPanelEvents(panel);
  return panel;
}

async function openSplitReading(): Promise<void> {
  ensurePanels();
  if (!panelTop || split.active || splitShell) return;
  closeReadingToolsMenu();
  try {
    await Promise.all([ensureBooks(), ensureVersions().catch(() => state.versions)]);
  } catch {
    // Sin índice no se puede dividir la lectura.
  }
  if (!panelTop || split.active || splitShell) return;
  if (!panelTop.state.bookFile || panelTop.state.chapter === null) {
    await cargarLectura();
  }
  const top = panelTop;
  if (!top.state.bookFile || top.state.chapter === null) return;
  // El panel superior parte de la lectura actual sin recargarla.
  top.state.scrollTop = top.canvas.scrollTop;
  top.state.navPrev = prevChapterRef(top.state.bookFile, top.state.chapter);
  top.state.navNext = nextChapterRef(top.state.bookFile, top.state.chapter);
  const availableVersionIds = state.versions.map((v) => v.id);
  const bottomVersionId = pickAlternateVersionId(
    top.state.versionId,
    availableVersionIds.length ? availableVersionIds : [top.state.versionId]
  );
  const bottomState = createBottomPanelState(top.state, {
    versionId: bottomVersionId,
    target: { file: top.state.bookFile, chapter: top.state.chapter },
  });
  split = {
    active: true,
    activePanel: "top",
    panels: { top: top.state, bottom: bottomState },
  };
  const shell = openSplitShell({
    onActivatePanel: (id) => activatePanel(id),
    onSwap: () => swapPanels(),
    onClose: () => closeSplitReading(),
  });
  if (!shell) {
    split = createSplitState({
      versionId: top.state.versionId,
      bookFile: top.state.bookFile,
      chapter: top.state.chapter,
      selectedSegmentId: top.state.selectedSegmentId,
      scrollTop: top.state.scrollTop,
      navPrev: top.state.navPrev,
      navNext: top.state.navNext,
    });
    top.state = split.panels.top;
    return;
  }
  splitShell = shell;
  top.panelEl = shell.topPanel;
  top.refEl = shell.topRef;
  byId("view-lectura")?.classList.add("split-active");
  shell.setActive("top");
  const bottom = ensureBottomPanel();
  if (!bottom) return;
  updatePanelHeader(top);
  updatePanelHeader(bottom);
  syncGlobalFromPanel(top);
  refreshDockContext();
  emit("split:changed", { active: true, activePanel: "top" });
  emit("verses:rendered", { panelId: "top" });
  const bottomFile = bottomState.bookFile;
  const bottomChapter = bottomState.chapter;
  if (bottomFile && bottomChapter !== null) {
    void navigatePanel(bottom, bottomFile, bottomChapter, { preserveScroll: true, preserveSelection: true });
  }
  top.canvas.scrollTop = top.state.scrollTop;
  top.state.scrollTop = top.canvas.scrollTop;
}

function activatePanel(id: PanelId): void {
  ensurePanels();
  if (!split.active || !splitShell || !panelBottom) return;
  const panel = id === "bottom" ? panelBottom : panelTop;
  if (!panel || !isCurrentPanel(panel)) return;
  const changed = split.activePanel !== id;
  split.activePanel = id;
  splitShell.setActive(id);
  const previousVersion = state.currentVersionId;
  const previousSegment = state.selectedSegmentId;
  syncGlobalFromPanel(panel);
  refreshDockContext();
  if (!changed) return;
  if (previousVersion !== panel.state.versionId) emit("version:changed", { id: panel.state.versionId });
  if (previousSegment !== panel.state.selectedSegmentId) {
    emit("verse:selected", { segmentId: panel.state.selectedSegmentId });
  }
  emitActivePanelLoaded(panel);
  emit("reading:panel-activated", { panelId: id });
}

function swapPanels(): void {
  if (!split.active || !panelTop || !panelBottom || !splitShell) return;
  splitShell.closeMenu();
  // Guarda la posición viva de desplazamiento en cada estado antes de intercambiarlos.
  panelTop.state.scrollTop = panelTop.canvas.scrollTop;
  panelBottom.state.scrollTop = panelBottom.canvas.scrollTop;
  const previousVersion = state.currentVersionId;
  const previousSegment = state.selectedSegmentId;
  split = swapPanelStates(split);
  panelTop.state = split.panels.top;
  panelBottom.state = split.panels.bottom;
  splitShell.setActive(split.activePanel);
  restorePanelView(panelTop);
  restorePanelView(panelBottom);
  const active = activePanel();
  if (active) {
    syncGlobalFromPanel(active);
    refreshDockContext();
    if (previousVersion !== active.state.versionId) emit("version:changed", { id: active.state.versionId });
    if (previousSegment !== active.state.selectedSegmentId) {
      emit("verse:selected", { segmentId: active.state.selectedSegmentId });
    }
    emitActivePanelLoaded(active);
  }
  emit("split:changed", { active: true, activePanel: split.activePanel, swapped: true });
}

function closeSplitReading(): void {
  if (!split.active || !panelTop || !splitShell) return;
  splitShell.closeMenu();
  panelTop.state.scrollTop = panelTop.canvas.scrollTop;
  if (panelBottom) panelBottom.state.scrollTop = panelBottom.canvas.scrollTop;
  const activeId = split.activePanel;
  const preserved = preservedPanelOnClose(split);
  splitShell.destroy();
  splitShell = null;
  byId("view-lectura")?.classList.remove("split-active");
  panelBottom = null;
  panelTop.panelEl = null;
  panelTop.refEl = null;
  split = {
    active: false,
    activePanel: "top",
    panels: { top: clonePanelState(preserved), bottom: createPanelState() },
  };
  panelTop.state = split.panels.top;
  if (activeId === "bottom") {
    renderPreservedInPrimary(panelTop);
  } else {
    updatePanelHeader(panelTop);
    panelTop.canvas.scrollTop = panelTop.state.scrollTop;
    panelTop.state.scrollTop = panelTop.canvas.scrollTop;
    syncGlobalFromPanel(panelTop);
    refreshDockContext();
    emitActivePanelLoaded(panelTop);
    emit("verses:rendered", { panelId: "top" });
  }
  const st = panelTop.state;
  if (st.versionId) {
    try {
      localStorage.setItem(VERSION_KEY, st.versionId);
    } catch {}
  }
  if (st.bookFile && st.chapter !== null) {
    const entry = bookEntry(st.bookFile);
    if (entry) saveLastRead(st.bookFile, st.chapter, entry.bookName);
  }
  state.lecturaCargada = true;
  emit("split:changed", { active: false, activePanel: "top", preservedPanel: activeId });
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
  ensurePanels();
  void ensureChapterMarksLoaded();
  preloadReadingData();
  byId("read-home-btn")?.addEventListener("click", () => showView("home"));
  byId("read-search-btn")?.addEventListener("click", () => runAction("search:open", state.currentView));

  byId("dock-menu")?.addEventListener("click", () => toggleReadingToolsMenu());
  byId("read-tools-menu")?.addEventListener("click", onReadingToolsMenuClick);
  on("view:changed", () => {
    closeReadingToolsMenu();
    splitShell?.closeMenu();
  });
  byId("dock-selector")?.addEventListener("click", () => openReadingPicker());
  byId("dock-immersive")?.addEventListener("click", () => runAction("reading:immersive"));
  byId("dock-prev")?.addEventListener("click", () => {
    const panel = activePanel();
    const target = panel?.state.navPrev;
    if (panel && target) void navigatePanel(panel, target.file, target.chapter);
  });
  byId("dock-next")?.addEventListener("click", () => {
    const panel = activePanel();
    const target = panel?.state.navNext;
    if (panel && target) void navigatePanel(panel, target.file, target.chapter);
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
  const panel = activePanel();
  if (!panel) return;
  void openPicker({
    initial: {
      versionId: panel.state.versionId,
      bookFile: panel.state.bookFile,
      chapter: panel.state.chapter,
    },
    onConfirm: (selection) => {
      void applyPickerSelection(selection);
    },
  });
}

/** Aplica la selección confirmada del selector al panel activo: navega una sola vez y solo si algo cambió. */
async function applyPickerSelection(selection: PickerSelection): Promise<void> {
  const panel = activePanel();
  if (!panel) return;
  const entry = bookEntry(selection.bookFile);
  if (!entry || !entry.chapters.includes(selection.chapter)) return;
  if (state.versions.length > 0 && !state.versions.some((v) => v.id === selection.versionId)) return;
  const st = panel.state;
  const versionChanged = selection.versionId !== st.versionId;
  const passageChanged = selection.bookFile !== st.bookFile || selection.chapter !== st.chapter;
  if (!versionChanged && !passageChanged) return;

  let targetVerse: number | null = null;
  if (versionChanged && !passageChanged && st.selectedSegmentId && st.bookFile && st.chapter !== null) {
    const segs = state.chapterCache.get(chapterKey(st.bookFile, st.chapter, st.versionId));
    targetVerse = segs?.find((s) => s.id === st.selectedSegmentId)?.number ?? null;
  }
  if (versionChanged) {
    st.versionId = selection.versionId;
    st.selectedSegmentId = null;
    if (isPanelActive(panel)) {
      state.currentVersionId = selection.versionId;
      emit("version:changed", { id: selection.versionId });
      try {
        localStorage.setItem(VERSION_KEY, selection.versionId);
      } catch {}
    }
    updatePanelHeader(panel);
  }
  const keepScroll = !passageChanged ? panel.canvas.scrollTop : null;
  await navigatePanel(panel, selection.bookFile, selection.chapter, { target: targetVerse });
  if (keepScroll !== null && targetVerse === null && panel.state.versionId === selection.versionId) {
    panel.canvas.scrollTop = keepScroll;
    panel.state.scrollTop = keepScroll;
  }
}

/** Swipe horizontal en el área de lectura: izquierda = siguiente, derecha = anterior (capítulo/libro). */
function initChapterSwipe(panel: ReadingPanel): void {
  const canvas = panel.canvas;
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
      const target = dx < 0 ? panel.state.navNext : panel.state.navPrev;
      if (target) void navigatePanel(panel, target.file, target.chapter);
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
      ensurePanels();
      if (split.active) {
        const active = activePanel();
        if (active) {
          syncGlobalFromPanel(active);
          refreshDockContext();
        }
      } else if (panelTop) {
        syncGlobalFromPanel(panelTop);
        refreshDockContext();
      }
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
      navigateActivePanel(file, chapter, target)
  );
  registerAction("reading:navigate", (file: string, chapter: number, target: string | number | null) =>
    navigateToVerse(file, chapter, target)
  );
  // Navegación desde el buscador con la versión del resultado (reutiliza el panel activo).
  registerAction(
    "reading:openVersion",
    async (file: string, chapter: number, target: string | number | null, versionId?: string) => {
      ensurePanels();
      const panel = activePanel();
      if (!panel) return;
      if (versionId && versionId !== panel.state.versionId) {
        panel.state.versionId = versionId;
        panel.state.selectedSegmentId = null;
        if (isPanelActive(panel)) {
          state.currentVersionId = versionId;
          emit("version:changed", { id: versionId });
          try {
            localStorage.setItem(VERSION_KEY, versionId);
          } catch {}
        }
        updatePanelHeader(panel);
      }
      await navigateToVerse(file, chapter, target);
    }
  );
  registerAction("reading:load", () => cargarLectura());
  registerAction("reading:immersive", () => openImmersive({ goToChapter }));
  registerAction("reading:splitOpen", () => openSplitReading());
  registerAction("reading:splitClose", () => closeSplitReading());
  registerAction("reading:splitSwap", () => swapPanels());
  registerDetectorBridge();
  registerInit(initReading);
  onChapterMarksChanged((change) => {
    emit("chaptermarks:changed", change);
    ensurePanels();
    if (panelTop) refreshChapterActions(panelTop);
    if (panelBottom) refreshChapterActions(panelBottom);
  });
  on("versions:loaded", () => {
    ensurePanels();
    if (panelTop) updatePanelHeader(panelTop);
    if (panelBottom) updatePanelHeader(panelBottom);
    refreshDockContext();
  });
}
