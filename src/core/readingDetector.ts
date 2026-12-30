/**
 * Motor local de detección de lectura (puro: sin DOM ni IndexedDB, reloj inyectable).
 *
 * Máquina de estados:
 *   READING   lectura probable (exposición sostenida en el viewport)
 *   IDLE      lector abierto sin actividad lectora detectable
 *   STUDYING  herramientas de estudio (hoja, selección/MAS, vault/buscador, inmersiva)
 *   INACTIVE  app oculta/segundo plano o lector cerrado
 *
 * Señales: versículos visibles con exposición acumulada (>= minExposureMs),
 * palabras nuevas (una sola vez por sesión), desplazamiento (rápido = no lectura),
 * visibilidad de la app, cambios de capítulo y herramientas de estudio.
 * WPM = palabras nuevas expuestas / minutos en ventana móvil; las ventanas fuera
 * de [minWpm, maxWpm] se descartan como indicador (la velocidad no es el único
 * criterio: la exposición sostenida del mismo fragmento también es lectura).
 */
import type { ReadingSession } from "./readingSessionStore.ts";

export type DetectorState = "READING" | "IDLE" | "STUDYING" | "INACTIVE";

export interface DetectorConfig {
  /** Intervalo de observación (ms). */
  tickMs: number;
  /** Ventana móvil de evaluación de WPM (ms). */
  windowMs: number;
  /** Exposición mínima de un fragmento para contar sus palabras (ms). */
  minExposureMs: number;
  /** Inactividad sin actividad ni exposición para salir de READING (ms). */
  inactivityMs: number;
  /** Velocidad mínima plausible (palabras/min). */
  minWpm: number;
  /** Velocidad máxima plausible (palabras/min). */
  maxWpm: number;
  /** Actividad sostenida mínima para entrar en READING (histéresis, ms). */
  hysteresisMs: number;
  /** Velocidad de desplazamiento considerada rápida (px/s). */
  rapidScrollPxPerSec: number;
  /** Ventana en la que se mide la velocidad de desplazamiento (ms). */
  rapidScrollWindowMs: number;
  /** Salto único que se considera desplazamiento rápido (px). */
  rapidScrollJumpPx: number;
  /** Proporción mínima visible de un versículo para exponerlo. */
  minVisibleRatio: number;
  /** Palabras mínimas en la ventana para tomar una muestra de WPM. */
  minWpmWords: number;
  /** Duración mínima de la ventana para estimar WPM (ms). */
  minWpmWindowMs: number;
  /** Intervalo de volcado de la sesión en curso (ms). */
  flushMs: number;
  /** Tiempo en IDLE tras el que se cierra la sesión en curso (ms). */
  sessionIdleCloseMs: number;
}

export const DEFAULT_DETECTOR_CONFIG: Readonly<DetectorConfig> = Object.freeze({
  tickMs: 1000,
  windowMs: 30000,
  minExposureMs: 1500,
  inactivityMs: 45000,
  minWpm: 80,
  maxWpm: 500,
  hysteresisMs: 2000,
  rapidScrollPxPerSec: 1800,
  rapidScrollWindowMs: 600,
  rapidScrollJumpPx: 700,
  minVisibleRatio: 0.5,
  minWpmWords: 3,
  minWpmWindowMs: 2000,
  flushMs: 15000,
  sessionIdleCloseMs: 300000,
});

let activeConfig: DetectorConfig = { ...DEFAULT_DETECTOR_CONFIG };

function positiveNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Modifica la configuración global del detector (parámetros centralizados). */
export function configureReadingDetector(partial: Partial<DetectorConfig> = {}): DetectorConfig {
  const next: DetectorConfig = { ...activeConfig };
  const keys = Object.keys(DEFAULT_DETECTOR_CONFIG) as (keyof DetectorConfig)[];
  for (const key of keys) {
    if (partial[key] === undefined) continue;
    next[key] = positiveNumber(partial[key], activeConfig[key]);
  }
  if (next.minWpm > next.maxWpm) {
    const swap = next.minWpm;
    next.minWpm = next.maxWpm;
    next.maxWpm = swap;
  }
  activeConfig = next;
  return { ...activeConfig };
}

export function getDetectorConfig(): DetectorConfig {
  return { ...activeConfig };
}

export function resetReadingDetectorConfig(): DetectorConfig {
  activeConfig = { ...DEFAULT_DETECTOR_CONFIG };
  return { ...activeConfig };
}

export interface StudyToolSignals {
  /** Hoja inferior de herramienta abierta (Comentarios, Interlineal, Strong, Comparador...). */
  sheetOpen: boolean;
  /** Selección de texto activa con el MAS propio (`.sel`). */
  textSelection: boolean;
  /** Gesto de selección de texto en curso (`html.hl-selecting`). */
  selecting: boolean;
}

/**
 * Criterio lectura vs estudio a partir de las señales de herramientas.
 * La selección de un versículo (`.verse.selected`/`.verse-actions`) y la lectura
 * inmersiva NO son estudio: solo las herramientas activas lo son. Vault y
 * buscador se clasifican por vista en la máquina de estados.
 */
export function isStudyToolActive(signals: StudyToolSignals): boolean {
  return signals.sheetOpen || signals.textSelection || signals.selecting;
}

export interface VisibleVerse {
  id: string;
  bookFile: string;
  chapter: number;
  verse?: number;
  words: number;
  /** Proporción visible 0..1 (por defecto 1). */
  ratio?: number;
}

export interface ChapterInfo {
  bookFile: string;
  chapter: number;
  versionId?: string;
}

export interface DetectorFeedInput {
  visible?: VisibleVerse[];
  scrollDeltaPx?: number;
  interaction?: boolean;
  studyTool?: boolean;
  appVisible?: boolean;
  view?: string;
  chapter?: ChapterInfo;
}

export interface DetectorTransition {
  state: DetectorState;
  previous: DetectorState;
  since: number;
  reason: string;
}

export interface DetectorStatus {
  state: DetectorState;
  since: number;
  sessionId: string | null;
  active: boolean;
}

export interface DetectorSnapshot extends DetectorStatus {
  session: ReadingSession | null;
  windowWpm: number | null;
  plausibleWpm: number | null;
  wordsInWindow: number;
  exposedVerses: number;
  engaged: boolean;
}

export interface ReadingDetector {
  feed(input: DetectorFeedInput, now?: number): DetectorSnapshot;
  tick(now?: number): DetectorSnapshot;
  onChapterChanged(chapter: ChapterInfo, now?: number): DetectorSnapshot;
  onVisibility(visible: boolean, now?: number): DetectorSnapshot;
  onStudyTool(open: boolean, now?: number): DetectorSnapshot;
  onView(view: string, now?: number): DetectorSnapshot;
  onScroll(deltaPx: number, now?: number): DetectorSnapshot;
  onInteraction(now?: number): DetectorSnapshot;
  endSession(now?: number, options?: { manual?: boolean; interrupted?: boolean }): ReadingSession | null;
  takeClosedSession(): ReadingSession | null;
  flush(now?: number): ReadingSession | null;
  resumeSession(session: ReadingSession, now?: number): void;
  getStatus(): DetectorStatus;
  getSession(): ReadingSession | null;
  getSnapshot(now?: number): DetectorSnapshot;
  getTransitions(): DetectorTransition[];
}

export interface CreateReadingDetectorOptions {
  now?: number | (() => number);
  config?: Partial<DetectorConfig>;
  idFactory?: (startedAt: number) => string;
  onTransition?: (transition: DetectorTransition) => void;
}

/** Cuenta tokens con al menos una letra (palabras del texto bíblico). */
export function countWords(text: string): number {
  const tokens = String(text || "").match(/[\p{L}\p{N}]+/gu);
  if (!tokens) return 0;
  let count = 0;
  for (const token of tokens) if (/\p{L}/u.test(token)) count += 1;
  return count;
}

export function verseKey(v: Pick<VisibleVerse, "id" | "bookFile" | "chapter" | "verse">): string {
  const ref = typeof v.verse === "number" && Number.isFinite(v.verse) ? String(v.verse) : v.id;
  return `${v.bookFile}:${v.chapter}:${ref}`;
}

function copySession(s: ReadingSession): ReadingSession {
  return { ...s, chapters: s.chapters.slice(), books: s.books.slice() };
}

function newSessionId(startedAt: number): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `rs_${startedAt.toString(36)}_${rand}`;
}

export function createReadingDetector(options: CreateReadingDetectorOptions = {}): ReadingDetector {
  const cfg: DetectorConfig = { ...getDetectorConfig(), ...(options.config ?? {}) };
  const clock: number | (() => number) = options.now ?? Date.now;
  const resolveNow = (arg?: number): number => {
    if (typeof arg === "number" && Number.isFinite(arg)) return arg;
    return typeof clock === "function" ? clock() : clock;
  };
  const idFactory = options.idFactory ?? newSessionId;

  let state: DetectorState = "INACTIVE";
  let since = resolveNow();
  let lastTickAt = since;
  let view = "home";
  let appVisible = true;
  let studyTool = false;
  let chapter: ChapterInfo | null = null;
  let visible: VisibleVerse[] = [];
  let engaged = false;

  let currentSession: ReadingSession | null = null;
  let lastClosed: ReadingSession | null = null;
  let wpmSum = 0;
  const exposedKeys = new Set<string>();
  const exposures = new Map<string, number>();
  let wordEvents: { t: number; words: number }[] = [];

  let lastActivityAt: number | null = null;
  let rampStartAt: number | null = null;
  let activityStartAt: number | null = null;
  let rapidUntil = 0;
  const scrollEvents: { t: number; abs: number }[] = [];

  const transitions: DetectorTransition[] = [];

  function setState(next: DetectorState, t: number, reason: string): void {
    if (next === state) return;
    const previous = state;
    state = next;
    since = t;
    const tr: DetectorTransition = { state: next, previous, since: t, reason };
    transitions.push(tr);
    if (transitions.length > 200) transitions.shift();
    try {
      options.onTransition?.(tr);
    } catch {
      /* un listener roto no rompe el motor */
    }
  }

  function ensureSession(t: number, startedAt: number): ReadingSession {
    if (currentSession?.open) return currentSession;
    exposedKeys.clear();
    exposures.clear();
    wordEvents = [];
    wpmSum = 0;
    currentSession = {
      id: idFactory(startedAt),
      startedAt,
      endedAt: null,
      updatedAt: startedAt,
      heartbeatAt: startedAt,
      open: true,
      interrupted: false,
      readingMs: 0,
      studyMs: 0,
      wordsExposed: 0,
      versesExposed: 0,
      chapters: [],
      books: [],
      wpmAvg: null,
      wpmSamples: 0,
    };
    lastActivityAt = t;
    return currentSession;
  }

  function addChapter(session: ReadingSession, bookFile: string, chapterNum: number): void {
    if (!bookFile) return;
    const key = `${bookFile}:${chapterNum}`;
    if (!session.chapters.includes(key)) session.chapters.push(key);
    if (!session.books.includes(bookFile)) session.books.push(bookFile);
  }

  function finalizeWpm(session: ReadingSession): void {
    if (session.wpmSamples > 0 && wpmSum > 0) {
      session.wpmAvg = Math.round((wpmSum / session.wpmSamples) * 10) / 10;
    } else {
      session.wpmAvg = null;
      session.wpmSamples = 0;
    }
  }

  function roundSession(session: ReadingSession): void {
    session.readingMs = Math.round(session.readingMs);
    session.studyMs = Math.round(session.studyMs);
    session.wordsExposed = Math.round(session.wordsExposed);
    session.versesExposed = Math.round(session.versesExposed);
  }

  function closeInternal(t: number, interrupted: boolean, manual: boolean): ReadingSession | null {
    const session = currentSession;
    if (!session || !session.open) return null;
    finalizeWpm(session);
    roundSession(session);
    const end = interrupted ? Math.max(session.startedAt, Math.min(session.heartbeatAt, t)) : Math.max(session.startedAt, t);
    session.open = false;
    session.endedAt = end;
    session.interrupted = interrupted;
    session.updatedAt = Math.max(session.startedAt, t);
    if (!interrupted) session.heartbeatAt = Math.max(session.heartbeatAt, end);
    const empty =
      session.readingMs <= 0 && session.studyMs <= 0 && session.wordsExposed <= 0 && session.versesExposed <= 0;
    const closed = empty ? null : copySession(session);
    currentSession = null;
    exposedKeys.clear();
    exposures.clear();
    wordEvents = [];
    wpmSum = 0;
    rampStartAt = null;
    activityStartAt = null;
    if (manual) {
      engaged = false;
      lastActivityAt = null;
      if (state === "READING") setState("IDLE", t, "session-ended");
    }
    return closed;
  }

  function windowStats(t: number): { words: number; wpm: number | null; elapsedMs: number } {
    const cutoff = t - cfg.windowMs;
    while (wordEvents.length && wordEvents[0].t < cutoff) wordEvents.shift();
    let words = 0;
    for (const ev of wordEvents) words += ev.words;
    if (words <= 0 || wordEvents.length === 0) return { words: 0, wpm: null, elapsedMs: 0 };
    const startRef = Math.max(activityStartAt ?? wordEvents[0].t, cutoff);
    const elapsedMs = Math.max(t - startRef, cfg.minWpmWindowMs, cfg.tickMs);
    const wpm = (words * 60000) / elapsedMs;
    return { words, wpm: Math.round(wpm * 10) / 10, elapsedMs };
  }

  function sampleWpm(t: number): void {
    if (!currentSession?.open) return;
    const { words, wpm } = windowStats(t);
    if (wpm === null || words < cfg.minWpmWords) return;
    if (wpm < cfg.minWpm || wpm > cfg.maxWpm) return;
    wpmSum += wpm;
    currentSession.wpmSamples += 1;
    currentSession.wpmAvg = Math.round((wpmSum / currentSession.wpmSamples) * 10) / 10;
  }

  function snapshot(t: number): DetectorSnapshot {
    const { words, wpm } = windowStats(t);
    const plausible = wpm !== null && wpm >= cfg.minWpm && wpm <= cfg.maxWpm ? wpm : null;
    const session = currentSession?.open ? copySession(currentSession) : null;
    return {
      state,
      since,
      sessionId: session?.id ?? null,
      active: !!session,
      session,
      windowWpm: wpm,
      plausibleWpm: plausible,
      wordsInWindow: words,
      exposedVerses: exposedKeys.size,
      engaged,
    };
  }

  function touchSession(t: number): void {
    if (!currentSession?.open) return;
    currentSession.updatedAt = Math.max(currentSession.updatedAt, t);
    currentSession.heartbeatAt = Math.max(currentSession.heartbeatAt, t);
  }

  function isStudyView(v: string): boolean {
    return v === "vault" || v === "buscador";
  }

  function handleScroll(deltaPx: number, t: number): void {
    const abs = Math.abs(Number(deltaPx) || 0);
    if (abs <= 0) return;
    scrollEvents.push({ t, abs });
    const cutoff = t - cfg.rapidScrollWindowMs;
    while (scrollEvents.length && scrollEvents[0].t < cutoff) scrollEvents.shift();
    let total = 0;
    for (const ev of scrollEvents) total += ev.abs;
    const span = Math.max(t - scrollEvents[0].t, 100);
    const velocity = (total / span) * 1000;
    const rapid = abs >= cfg.rapidScrollJumpPx || velocity > cfg.rapidScrollPxPerSec;
    if (rapid) {
      rapidUntil = Math.max(rapidUntil, t + cfg.rapidScrollWindowMs);
      if (state !== "READING") {
        rampStartAt = null;
      }
      return;
    }
    if (view === "lectura" && appVisible && !studyTool) {
      engaged = true;
      if (currentSession?.open) {
        lastActivityAt = t;
        touchSession(t);
      }
      if (state === "READING") lastActivityAt = t;
    }
  }

  function handleInteraction(t: number): void {
    if (view !== "lectura" || !appVisible || studyTool) return;
    engaged = true;
    if (currentSession?.open) {
      lastActivityAt = t;
      touchSession(t);
    }
    if (state === "READING") lastActivityAt = t;
  }

  function handleStudyTool(open: boolean, t: number): void {
    if (studyTool === open) return;
    studyTool = open;
    lastTickAt = t;
    if (open) {
      rampStartAt = null;
      if (appVisible && (view === "lectura" || isStudyView(view))) {
        ensureSession(t, t);
        lastActivityAt = t;
        touchSession(t);
        setState("STUDYING", t, "study-tool");
      }
    } else if (appVisible && view === "lectura") {
      rampStartAt = null;
      setState("IDLE", t, "study-tool-closed");
    }
  }

  function handleVisibility(next: boolean, t: number): void {
    if (appVisible === next) return;
    appVisible = next;
    lastTickAt = t;
    if (!next) {
      rampStartAt = null;
      if (currentSession?.open) {
        currentSession.heartbeatAt = Math.max(currentSession.heartbeatAt, t);
        currentSession.updatedAt = Math.max(currentSession.updatedAt, t);
      }
      setState("INACTIVE", t, "app-hidden");
      return;
    }
    if (view === "lectura") {
      if (studyTool) {
        if (appVisible) {
          ensureSession(t, t);
          setState("STUDYING", t, "resume-study-tool");
        }
      } else {
        setState("IDLE", t, "resume-reader");
      }
    } else if (isStudyView(view)) {
      ensureSession(t, t);
      setState("STUDYING", t, "resume-study-view");
    } else {
      setState("INACTIVE", t, "resume-closed");
    }
  }

  function handleView(next: string, t: number): void {
    if (view === next) return;
    view = next;
    lastTickAt = t;
    rampStartAt = null;
    if (next === "lectura") {
      engaged = false;
      lastActivityAt = null;
      if (!appVisible) {
        setState("INACTIVE", t, "app-hidden");
      } else if (studyTool) {
        ensureSession(t, t);
        setState("STUDYING", t, "study-tool");
      } else {
        setState("IDLE", t, "reader-open");
      }
      return;
    }
    if (isStudyView(next)) {
      if (!appVisible) {
        setState("INACTIVE", t, "app-hidden");
      } else {
        ensureSession(t, t);
        lastActivityAt = t;
        touchSession(t);
        setState("STUDYING", t, "study-view");
      }
      return;
    }
    const closed = closeInternal(t, false, false);
    if (closed) lastClosed = closed;
    setState("INACTIVE", t, "reader-closed");
  }

  function handleChapterChanged(info: ChapterInfo, t: number): void {
    const hadChapter = !!chapter;
    chapter = { ...info };
    exposures.clear();
    visible = [];
    if (hadChapter && view === "lectura" && appVisible && !studyTool) {
      engaged = true;
      if (currentSession?.open) {
        addChapter(currentSession, info.bookFile, info.chapter);
        lastActivityAt = t;
        touchSession(t);
      }
    }
  }

  function tick(nowArg?: number): DetectorSnapshot {
    const t = resolveNow(nowArg);
    if (t < lastTickAt) lastTickAt = t;
    let dt = t - lastTickAt;
    lastTickAt = t;
    if (dt < 0) dt = 0;
    const maxDt = Math.max(cfg.tickMs * 2, 1);
    if (dt > maxDt) dt = maxDt;

    if (!appVisible) {
      rampStartAt = null;
      setState("INACTIVE", t, "app-hidden");
      return snapshot(t);
    }

    const inReader = view === "lectura";
    const inStudyView = isStudyView(view);
    if (!inReader && !inStudyView) {
      if (currentSession?.open) {
        const closed = closeInternal(t, false, false);
        if (closed) lastClosed = closed;
      }
      setState("INACTIVE", t, "reader-closed");
      rampStartAt = null;
      return snapshot(t);
    }

    if (inStudyView || (inReader && studyTool)) {
      if (state !== "STUDYING") setState("STUDYING", t, inStudyView ? "study-view" : "study-tool");
      rampStartAt = null;
      ensureSession(t, t);
      if (currentSession?.open) {
        currentSession.studyMs += dt;
        lastActivityAt = t;
        touchSession(t);
      }
      return snapshot(t);
    }

    if (state === "INACTIVE" || state === "STUDYING") {
      setState("IDLE", t, state === "STUDYING" ? "reader-return" : "reader-open");
      rampStartAt = null;
    }

    if (lastActivityAt !== null && t - lastActivityAt > cfg.windowMs) {
      activityStartAt = null;
    }

    const rapid = t < rapidUntil;
    let activity = false;
    let exposedThisTick = 0;
    if (engaged && !rapid && visible.length > 0) {
      for (const v of visible) {
        const ratio = typeof v.ratio === "number" ? v.ratio : 1;
        if (ratio < cfg.minVisibleRatio) continue;
        if (!currentSession?.open) ensureSession(t, t);
        const key = verseKey(v);
        const prev = exposures.get(key) ?? 0;
        const next = prev + dt;
        exposures.set(key, next);
        activity = true;
        if (next >= cfg.minExposureMs && !exposedKeys.has(key)) {
          exposedKeys.add(key);
          exposedThisTick += 1;
          const words = Math.max(0, Math.round(Number(v.words) || 0));
          const session = ensureSession(t, t);
          session.wordsExposed += words;
          session.versesExposed += 1;
          addChapter(session, v.bookFile, v.chapter);
          wordEvents.push({ t, words });
          touchSession(t);
        }
      }
    }

    if (activity) {
      lastActivityAt = t;
      if (activityStartAt === null) activityStartAt = t;
      if (state !== "READING" && rampStartAt === null) rampStartAt = t;
      if (exposedThisTick > 0) sampleWpm(t);
    } else if (state !== "READING") {
      rampStartAt = null;
    }

    if (state === "READING") {
      if (currentSession?.open) {
        currentSession.readingMs += dt;
        touchSession(t);
      }
      const last = lastActivityAt ?? -Infinity;
      if (t - last >= cfg.inactivityMs) {
        setState("IDLE", t, "inactivity");
        rampStartAt = null;
      } else if (currentSession?.open && lastActivityAt !== null && t - last >= cfg.sessionIdleCloseMs) {
        const closed = closeInternal(lastActivityAt, false, false);
        if (closed) lastClosed = closed;
      }
    } else if (state === "IDLE") {
      if (activity && rampStartAt !== null && t - rampStartAt >= cfg.hysteresisMs) {
        if (!currentSession?.open) ensureSession(t, rampStartAt);
        setState("READING", t, "sustained-activity");
      } else if (currentSession?.open && lastActivityAt !== null && t - lastActivityAt >= cfg.sessionIdleCloseMs) {
        const closed = closeInternal(lastActivityAt, false, false);
        if (closed) lastClosed = closed;
      }
    }

    return snapshot(t);
  }

  function feed(input: DetectorFeedInput, nowArg?: number): DetectorSnapshot {
    const t = resolveNow(nowArg);
    if (input.visible) {
      visible = input.visible.map((v) => ({
        id: String(v.id),
        bookFile: String(v.bookFile || ""),
        chapter: Number(v.chapter) || 0,
        verse: typeof v.verse === "number" && Number.isFinite(v.verse) ? v.verse : undefined,
        words: Math.max(0, Number(v.words) || 0),
        ratio: typeof v.ratio === "number" ? v.ratio : 1,
      }));
    }
    if (typeof input.scrollDeltaPx === "number") handleScroll(input.scrollDeltaPx, t);
    if (input.interaction) handleInteraction(t);
    if (typeof input.appVisible === "boolean") handleVisibility(input.appVisible, t);
    if (typeof input.view === "string") handleView(input.view, t);
    if (typeof input.studyTool === "boolean") handleStudyTool(input.studyTool, t);
    if (input.chapter) handleChapterChanged(input.chapter, t);
    return snapshot(t);
  }

  const detector: ReadingDetector = {
    feed,
    tick,
    onChapterChanged(chapterInfo, nowArg) {
      handleChapterChanged(chapterInfo, resolveNow(nowArg));
      return snapshot(resolveNow(nowArg));
    },
    onVisibility(nextVisible, nowArg) {
      const t = resolveNow(nowArg);
      handleVisibility(nextVisible, t);
      return snapshot(t);
    },
    onStudyTool(open, nowArg) {
      const t = resolveNow(nowArg);
      handleStudyTool(open, t);
      return snapshot(t);
    },
    onView(nextView, nowArg) {
      const t = resolveNow(nowArg);
      handleView(nextView, t);
      return snapshot(t);
    },
    onScroll(deltaPx, nowArg) {
      const t = resolveNow(nowArg);
      handleScroll(deltaPx, t);
      return snapshot(t);
    },
    onInteraction(nowArg) {
      const t = resolveNow(nowArg);
      handleInteraction(t);
      return snapshot(t);
    },
    endSession(nowArg, endOptions = {}) {
      const t = resolveNow(nowArg);
      const closed = closeInternal(t, endOptions.interrupted === true, endOptions.manual !== false);
      lastClosed = null;
      return closed;
    },
    takeClosedSession() {
      const closed = lastClosed;
      lastClosed = null;
      return closed;
    },
    flush(nowArg) {
      const t = resolveNow(nowArg);
      const session = currentSession;
      if (!session?.open) return null;
      finalizeWpm(session);
      roundSession(session);
      if (state === "READING" || state === "STUDYING") {
        session.updatedAt = Math.max(session.updatedAt, t);
        session.heartbeatAt = Math.max(session.heartbeatAt, t);
      }
      return copySession(session);
    },
    resumeSession(session, nowArg) {
      const t = resolveNow(nowArg);
      const copy = copySession(session);
      copy.open = true;
      copy.endedAt = null;
      copy.interrupted = false;
      copy.updatedAt = t;
      copy.heartbeatAt = t;
      currentSession = copy;
      wpmSum = (copy.wpmAvg ?? 0) * copy.wpmSamples;
      exposedKeys.clear();
      exposures.clear();
      wordEvents = [];
      engaged = false;
      rampStartAt = null;
      activityStartAt = null;
      lastActivityAt = null;
      lastTickAt = t;
    },
    getStatus() {
      return { state, since, sessionId: currentSession?.open ? currentSession.id : null, active: !!currentSession?.open };
    },
    getSession() {
      return currentSession?.open ? copySession(currentSession) : null;
    },
    getSnapshot(nowArg) {
      return snapshot(resolveNow(nowArg));
    },
    getTransitions() {
      return transitions.map((tr) => ({ ...tr }));
    },
  };

  return detector;
}
