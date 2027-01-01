/**
 * Puente DOM del detector de lectura: conecta el motor puro
 * (`core/readingDetector.ts`) con la vista Lectura real y persiste las sesiones
 * y agregados diarios (`core/readingSessionStore.ts`).
 *
 * - IntersectionObserver sobre `.verse` de `#verses-container` (root `#reading-canvas`).
 * - Scroll pasivo de `#reading-canvas`, interacción (pointer/touch/teclado) en `#view-lectura`.
 * - Bus: chapter:loaded, view:changed, version:changed, verse:selected.
 * - Ciclo de vida: visibilitychange, pagehide, focus/blur.
 * - Herramientas de estudio: `#bottom-sheet.open`, selección/MAS (`.verse.selected`,
 *   `.sel`, `hl-selecting`), `#immersive-layer` / `immersive-active`, vault/buscador.
 * - Un tick de 1000 ms solo mientras la pestaña está visible, la ventana enfocada
 *   y el detector no está INACTIVE; el intervalo se limpia al ocultar/cerrar.
 */
import {
  configureReadingDetector,
  countWords,
  createReadingDetector,
  getDetectorConfig,
  isStudyToolActive,
  type ChapterInfo,
  type DetectorSnapshot,
  type ReadingDetector,
  type VisibleVerse,
} from "../../core/readingDetector.ts";
import {
  ensureReadingSessionsLoaded,
  getOpenSession,
  recoverInterruptedSessions,
  saveSession,
  type ReadingSession,
} from "../../core/readingSessionStore.ts";
import { emit, on } from "../../app/bus.ts";
import { byId } from "../../app/data.ts";
import { registerAction, registerInit } from "../../app/registry.ts";
import { state } from "../../app/state.ts";
import { preferences } from "../../core/preferences.ts";

let detector: ReadingDetector | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let persistChain: Promise<void> = Promise.resolve();
let lastState = "";
let lastSince = -1;
let lastFlushAt = 0;
let documentVisible = true;
let windowFocused = true;
let studyToolActive = false;
let currentChapter: ChapterInfo | null = null;
let verseEls: HTMLElement[] = [];
let io: IntersectionObserver | null = null;
const ratios = new WeakMap<Element, number>();
let lastScrollTop = 0;
let initialized = false;
let detectorEnabled = true;

let rebindTimer: ReturnType<typeof setTimeout> | null = null;
let flagTimer: ReturnType<typeof setTimeout> | null = null;

function nowMs(): number {
  return Date.now();
}

function enqueuePersist(job: () => Promise<void>): void {
  persistChain = persistChain.then(job).catch(() => {
    /* el respaldo en memoria del store sigue disponible */
  });
}

function persistOpen(session: ReadingSession, notify = true): void {
  enqueuePersist(async () => {
    await saveSession(session);
    if (notify) emit("reading:session-updated", { sessionId: session.id, open: true });
  });
}

function persistClosed(session: ReadingSession): void {
  enqueuePersist(async () => {
    await saveSession(session);
    emit("reading:session-updated", { sessionId: session.id, open: false });
  });
}

function emitState(snap: DetectorSnapshot): void {
  if (snap.state === lastState && snap.since === lastSince) return;
  lastState = snap.state;
  lastSince = snap.since;
  emit("reading:detector-state", { state: snap.state, since: snap.since });
}

function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function startTimer(): void {
  if (timer !== null || !detector) return;
  const cfg = getDetectorConfig();
  timer = setInterval(() => tickOnce(), cfg.tickMs);
}

function effectiveVisible(): boolean {
  return documentVisible && windowFocused;
}

function updateTimer(snap: DetectorSnapshot): void {
  if (detectorEnabled && effectiveVisible() && snap.state !== "INACTIVE") startTimer();
  else stopTimer();
}

function applyDetectorPrefs(): void {
  detectorEnabled = preferences.get("reading.detectorEnabled");
  configureReadingDetector({
    windowMs: preferences.get("reading.detectorWindowSec") * 1000,
    minExposureMs: preferences.get("reading.detectorMinExposureMs"),
    inactivityMs: preferences.get("reading.detectorInactivitySec") * 1000,
  });
}

function reactToDetectorPrefs(): void {
  applyDetectorPrefs();
  if (!detector) return;
  const now = nowMs();
  if (!detectorEnabled) {
    const closed = detector.endSession(now, { manual: true });
    if (closed) persistClosed(closed);
    const snap = detector.onView("__disabled__", now);
    sync(snap, now, { flushOnTransition: false });
    stopTimer();
    return;
  }
  detector.onVisibility(effectiveVisible(), now);
  const snap = detector.onView(state.currentView || "home", now);
  sync(snap, now, { flushOnTransition: false });
  updateTimer(snap);
}

function flushNow(now: number = nowMs(), notify = true): void {
  if (!detector) return;
  const session = detector.flush(now);
  if (!session) return;
  lastFlushAt = now;
  persistOpen(session, notify);
}

function sync(snap: DetectorSnapshot, now: number, options: { flushOnTransition?: boolean } = {}): void {
  const changed = snap.state !== lastState || snap.since !== lastSince;
  emitState(snap);
  const closed = detector?.takeClosedSession();
  if (closed) persistClosed(closed);
  if (changed && options.flushOnTransition !== false && snap.session) {
    lastFlushAt = now;
    persistOpen(snap.session, true);
  }
  updateTimer(snap);
}

function currentChapterInfo(): ChapterInfo | null {
  if (currentChapter) return currentChapter;
  if (state.selectedBookFile && state.selectedChapter !== null) {
    return { bookFile: state.selectedBookFile, chapter: state.selectedChapter, versionId: state.currentVersionId };
  }
  return null;
}

function activeCanvas(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".reading-panel[data-active='true'] .reading-canvas") || byId("reading-canvas");
}

function activeVersesContainer(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>(".reading-panel[data-active='true'] .verses-container") ||
    byId("verses-container")
  );
}

function seedRatios(): void {
  const root = activeCanvas();
  if (!root) return;
  const rootRect = root.getBoundingClientRect();
  for (const el of verseEls) {
    const rect = el.getBoundingClientRect();
    const height = rect.height || 1;
    const overlap = Math.max(0, Math.min(rect.bottom, rootRect.bottom) - Math.max(rect.top, rootRect.top));
    ratios.set(el, Math.max(0, Math.min(1, overlap / height)));
  }
}

function bindVerseObserver(): void {
  const container = activeVersesContainer();
  if (!container) return;
  const next = Array.from(container.querySelectorAll<HTMLElement>(".verse[data-segment-id]"));
  const same = next.length === verseEls.length && next.every((el, index) => el === verseEls[index]);
  if (same) return;
  if (io) {
    io.disconnect();
    io = null;
  }
  verseEls = next;
  const root = activeCanvas();
  if (root) lastScrollTop = root.scrollTop;
  if (verseEls.length === 0) return;
  if (typeof IntersectionObserver === "undefined" || !root) {
    seedRatios();
    return;
  }
  io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        ratios.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0);
      }
    },
    { root, threshold: [0, 0.25, 0.5, 0.75, 1] }
  );
  for (const el of verseEls) io.observe(el);
  seedRatios();
}

function scheduleRebind(): void {
  if (rebindTimer !== null) clearTimeout(rebindTimer);
  rebindTimer = setTimeout(() => {
    rebindTimer = null;
    bindVerseObserver();
  }, 60);
}

function scheduleStudyFlags(): void {
  if (flagTimer !== null) clearTimeout(flagTimer);
  flagTimer = setTimeout(() => {
    flagTimer = null;
    updateStudyFlags(nowMs());
  }, 30);
}

/**
 * Criterio lectura vs estudio del puente:
 * - La lectura normal (incluida la inmersiva) y el versículo seleccionado con su
 *   barra de acciones son LECTURA.
 * - Solo las herramientas de estudio activas (hoja de herramienta abierta,
 *   selección de texto/MAS en uso) son STUDYING; vault y buscador los marca el
 *   motor por vista.
 */
function computeStudyActive(): boolean {
  const sheetOpen = !!byId("bottom-sheet")?.classList.contains("open");
  const textSelection = !!document.querySelector(".verses-container .sel");
  const selecting = document.documentElement.classList.contains("hl-selecting");
  return isStudyToolActive({ sheetOpen, textSelection, selecting });
}

function updateStudyFlags(now: number = nowMs()): void {
  const active = computeStudyActive();
  if (active === studyToolActive) return;
  studyToolActive = active;
  if (!detector) return;
  const snap = detector.onStudyTool(active, now);
  sync(snap, now);
}

function collectVisible(): VisibleVerse[] {
  const ch = currentChapterInfo();
  if (!ch) return [];
  const cfg = getDetectorConfig();
  const out: VisibleVerse[] = [];
  for (const el of verseEls) {
    if (!el.isConnected) continue;
    const ratio = ratios.get(el) ?? 0;
    if (ratio < cfg.minVisibleRatio) continue;
    const id = el.getAttribute("data-segment-id") || "";
    if (!id) continue;
    const text = el.querySelector(".verse-text")?.textContent || "";
    const numText = el.querySelector(".verse-number")?.textContent || "";
    const verse = parseInt(numText, 10);
    out.push({
      id,
      bookFile: ch.bookFile,
      chapter: ch.chapter,
      verse: Number.isFinite(verse) ? verse : undefined,
      words: countWords(text),
      ratio,
    });
  }
  return out;
}

function tickOnce(): void {
  if (!detector) return;
  if (!detectorEnabled) {
    stopTimer();
    return;
  }
  if (!effectiveVisible()) {
    stopTimer();
    return;
  }
  const now = nowMs();
  updateStudyFlags(now);
  const visible = collectVisible();
  detector.feed({ visible }, now);
  const snap = detector.tick(now);
  sync(snap, now);
  const cfg = getDetectorConfig();
  const open = detector.getSession();
  if (open && now - lastFlushAt >= cfg.flushMs) {
    lastFlushAt = now;
    persistOpen(open, true);
  }
}

function onVisibilityChange(): void {
  if (!detector || !detectorEnabled) return;
  const now = nowMs();
  documentVisible = typeof document === "undefined" ? true : document.visibilityState !== "hidden";
  const visible = effectiveVisible();
  const snap = detector.onVisibility(visible, now);
  sync(snap, now, { flushOnTransition: false });
  if (!visible) {
    flushNow(now);
    stopTimer();
  }
}

function onFocusChange(focused: boolean): void {
  if (windowFocused === focused) return;
  windowFocused = focused;
  onVisibilityChange();
}

function onPageHide(): void {
  flushNow(nowMs());
  stopTimer();
}

function onInteractionEvent(): void {
  if (!detector || !detectorEnabled) return;
  const now = nowMs();
  const snap = detector.onInteraction(now);
  sync(snap, now);
}

function onImmersiveInteractionEvent(e: Event): void {
  const target = e.target as Element | null;
  if (!target?.closest?.("#immersive-layer")) return;
  onInteractionEvent();
}

function onImmersiveKeyEvent(): void {
  if (!byId("immersive-layer")) return;
  onInteractionEvent();
}

function onScrollEvent(): void {
  const canvas = activeCanvas();
  if (!canvas || !detector || !detectorEnabled) return;
  const top = canvas.scrollTop;
  const delta = top - lastScrollTop;
  lastScrollTop = top;
  if (Math.abs(delta) < 0.5) return;
  const now = nowMs();
  const snap = detector.onScroll(delta, now);
  sync(snap, now);
}

let lastImmersiveScrollTop = 0;

function onImmersiveScrollEvent(e: Event): void {
  const target = e.target as HTMLElement | null;
  if (target?.id !== "imm-scroll" || !detector || !detectorEnabled) return;
  const top = target.scrollTop;
  const delta = top - lastImmersiveScrollTop;
  lastImmersiveScrollTop = top;
  if (Math.abs(delta) < 0.5) return;
  const now = nowMs();
  const snap = detector.onScroll(delta, now);
  sync(snap, now);
}

function onChapterLoaded(payload: unknown): void {
  if (!detector || !detectorEnabled) return;
  const now = nowMs();
  const p = (payload || {}) as { file?: string; chapter?: number; versionId?: string };
  if (p.file && typeof p.chapter === "number") {
    currentChapter = { bookFile: p.file, chapter: p.chapter, versionId: p.versionId || state.currentVersionId };
    const snap = detector.onChapterChanged(currentChapter, now);
    sync(snap, now);
  }
  bindVerseObserver();
  const canvas = activeCanvas();
  if (canvas) lastScrollTop = canvas.scrollTop;
  const immScroll = document.getElementById("imm-scroll");
  if (immScroll) lastImmersiveScrollTop = immScroll.scrollTop;
  flushNow(now);
}

function onViewChanged(payload: unknown): void {
  if (!detector || !detectorEnabled) return;
  const now = nowMs();
  const p = (payload || {}) as { from?: string; to?: string };
  const to = p.to || state.currentView || "home";
  updateStudyFlags(now);
  if (to === "lectura") {
    if (state.selectedBookFile && state.selectedChapter !== null) {
      currentChapter = {
        bookFile: state.selectedBookFile,
        chapter: state.selectedChapter,
        versionId: state.currentVersionId,
      };
      const snapChapter = detector.onChapterChanged(currentChapter, now);
      sync(snapChapter, now);
    }
    bindVerseObserver();
  }
  const snap = detector.onView(to, now);
  sync(snap, now);
}

function onVerseSelected(): void {
  scheduleStudyFlags();
  scheduleRebind();
}

function observeDom(): void {
  const sheet = byId("bottom-sheet");
  if (sheet && typeof MutationObserver !== "undefined") {
    const sheetObserver = new MutationObserver(() => scheduleStudyFlags());
    sheetObserver.observe(sheet, { attributes: true, attributeFilter: ["class"] });
  }
  const container = activeVersesContainer();
  if (container && typeof MutationObserver !== "undefined") {
    const versesObserver = new MutationObserver(() => {
      scheduleStudyFlags();
      scheduleRebind();
    });
    versesObserver.observe(container, { childList: true, subtree: true });
  }
  if (typeof MutationObserver !== "undefined") {
    const bodyObserver = new MutationObserver(() => {
      scheduleStudyFlags();
      scheduleRebind();
    });
    bodyObserver.observe(document.body, { childList: true });
    const classObserver = new MutationObserver(() => scheduleStudyFlags());
    classObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
}

async function initDetectorBridge(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    await ensureReadingSessionsLoaded();
    const now = nowMs();
    const recovered = await recoverInterruptedSessions(now);
    for (const session of recovered) {
      emit("reading:session-updated", { sessionId: session.id, open: false });
    }
    applyDetectorPrefs();
    detector = createReadingDetector({ now: () => Date.now() });
    const open = getOpenSession();
    if (open) detector.resumeSession(open, now);

    documentVisible = typeof document === "undefined" ? true : document.visibilityState !== "hidden";
    windowFocused = true;
    const initialView = detectorEnabled ? state.currentView || "home" : "__disabled__";
    detector.onView(initialView, now);
    for (const key of [
      "reading.detectorEnabled",
      "reading.detectorWindowSec",
      "reading.detectorMinExposureMs",
      "reading.detectorInactivitySec",
    ] as const) {
      preferences.subscribe(key, () => reactToDetectorPrefs());
    }
    if (!documentVisible) detector.onVisibility(false, now);
    if (state.selectedBookFile && state.selectedChapter !== null) {
      currentChapter = { bookFile: state.selectedBookFile, chapter: state.selectedChapter, versionId: state.currentVersionId };
      detector.onChapterChanged(currentChapter, now);
    }
    studyToolActive = computeStudyActive();
    if (studyToolActive) detector.onStudyTool(true, now);

    bindVerseObserver();
    observeDom();
    sync(detector.getSnapshot(now), now, { flushOnTransition: false });

    on("chapter:loaded", onChapterLoaded);
    on("view:changed", onViewChanged);
    on("version:changed", () => scheduleRebind());
    on("verse:selected", onVerseSelected);
    on("verses:rendered", () => {
      scheduleStudyFlags();
      scheduleRebind();
    });

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onPageHide);
    window.addEventListener("blur", () => onFocusChange(false));
    window.addEventListener("focus", () => onFocusChange(true));
    document.addEventListener("freeze", () => onVisibilityChange());
    document.addEventListener("resume", () => onVisibilityChange());

    const viewEl = byId("view-lectura");
    if (viewEl) {
      viewEl.addEventListener("pointerdown", onInteractionEvent, { passive: true });
      viewEl.addEventListener("touchstart", onInteractionEvent, { passive: true });
      viewEl.addEventListener("keydown", onInteractionEvent);
    }
    const canvas = activeCanvas();
    if (canvas) {
      lastScrollTop = canvas.scrollTop;
      canvas.addEventListener("scroll", onScrollEvent, { passive: true });
    }
    if (viewEl) {
      viewEl.addEventListener(
        "scroll",
        (e) => {
          const target = e.target as HTMLElement | null;
          if (!target || !target.classList?.contains("reading-canvas")) return;
          if (target !== activeCanvas()) return;
          onScrollEvent();
        },
        { passive: true, capture: true }
      );
    }
    // Lectura inmersiva: su scroller propio y sus gestos también son lectura.
    document.addEventListener("scroll", onImmersiveScrollEvent, { capture: true, passive: true });
    document.addEventListener("pointerdown", onImmersiveInteractionEvent, { capture: true, passive: true });
    document.addEventListener("touchstart", onImmersiveInteractionEvent, { capture: true, passive: true });
    document.addEventListener("keydown", onImmersiveKeyEvent, { capture: true });
  } catch (err) {
    console.error("Detector de lectura: no se pudo inicializar", err);
  }
}

/** Registra acciones y el inicializador del puente (llamado desde reading/index.ts). */
export function registerDetectorBridge(): void {
  registerAction("reading:detectorStatus", () => {
    if (!detector) return { state: "INACTIVE", since: nowMs(), sessionId: null, active: false };
    return detector.getStatus();
  });
  registerAction("reading:endSession", () => {
    if (!detector) return { closed: false };
    const now = nowMs();
    const closed = detector.endSession(now, { manual: true });
    if (!closed) return { closed: false };
    persistClosed(closed);
    sync(detector.getSnapshot(now), now, { flushOnTransition: false });
    return { closed: true };
  });
  registerInit(() => {
    void initDetectorBridge();
  });
}
