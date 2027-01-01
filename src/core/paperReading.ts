/**
 * Cronómetro puro de «Leer en papel»: iniciar, pausar, reanudar y finalizar.
 * El tiempo activo (sin pausas) se convierte en una sesión de lectura cerrada
 * compatible con `reading_sessions` y los agregados diarios de estadísticas.
 */
import type { ReadingSession } from "./readingSessionStore.ts";

export type PaperTimerStatus = "idle" | "running" | "paused";

export interface PaperTimerState {
  status: PaperTimerStatus;
  startedAt: number | null;
  accumulatedMs: number;
  runningSince: number | null;
}

/** Una sesión de menos de 1 s no se guarda para no ensuciar estadísticas. */
export const PAPER_MIN_SESSION_MS = 1000;

export function createPaperTimer(): PaperTimerState {
  return { status: "idle", startedAt: null, accumulatedMs: 0, runningSince: null };
}

export function startPaperTimer(now: number): PaperTimerState {
  return { status: "running", startedAt: now, accumulatedMs: 0, runningSince: now };
}

export function pausePaperTimer(state: PaperTimerState, now: number): PaperTimerState {
  if (state.status !== "running" || state.runningSince === null) return state;
  return {
    status: "paused",
    startedAt: state.startedAt,
    accumulatedMs: state.accumulatedMs + Math.max(0, now - state.runningSince),
    runningSince: null,
  };
}

export function resumePaperTimer(state: PaperTimerState, now: number): PaperTimerState {
  if (state.status !== "paused" || state.startedAt === null) return state;
  return {
    status: "running",
    startedAt: state.startedAt,
    accumulatedMs: state.accumulatedMs,
    runningSince: now,
  };
}

export function elapsedPaperMs(state: PaperTimerState, now: number): number {
  const running = state.status === "running" && state.runningSince !== null ? Math.max(0, now - state.runningSince) : 0;
  return Math.max(0, state.accumulatedMs + running);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${pad2(minutes)}:${pad2(seconds)}`;
}

export interface PaperSessionResult {
  totalMs: number;
  session: ReadingSession | null;
}

/** Cierra el cronómetro y devuelve la sesión de lectura (o null si fue demasiado corta). */
export function finishPaperTimer(state: PaperTimerState, now: number, id: string): PaperSessionResult {
  const totalMs = Math.round(elapsedPaperMs(state, now));
  if (state.startedAt === null || totalMs < PAPER_MIN_SESSION_MS || !id) {
    return { totalMs, session: null };
  }
  const endedAt = Math.max(state.startedAt, now);
  const session: ReadingSession = {
    id,
    startedAt: state.startedAt,
    endedAt,
    updatedAt: now,
    heartbeatAt: now,
    open: false,
    interrupted: false,
    readingMs: totalMs,
    studyMs: 0,
    wordsExposed: 0,
    versesExposed: 0,
    chapters: [],
    books: [],
    wpmAvg: null,
    wpmSamples: 0,
  };
  return { totalMs, session };
}
