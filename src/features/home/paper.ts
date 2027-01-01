import { emit } from "../../app/bus.ts";
import { byId, escapeHtml } from "../../app/data.ts";
import { openSheetView } from "../../app/sheet.ts";
import {
  createPaperTimer,
  elapsedPaperMs,
  finishPaperTimer,
  formatClock,
  PAPER_MIN_SESSION_MS,
  pausePaperTimer,
  resumePaperTimer,
  startPaperTimer,
  type PaperTimerState,
} from "../../core/paperReading.ts";
import { formatDayLabel, formatDuration, localDateKey } from "../../core/readingStats.ts";
import { scheduleStatsRefresh } from "../../core/readingStatsService.ts";
import { ensureReadingSessionsLoaded, newReadingSessionId, saveSession } from "../../core/readingSessionStore.ts";

let timer: PaperTimerState = createPaperTimer();
let tickId: number | null = null;
let savedMessage = "";
let saving = false;
let sheetOpen = false;

function statusLabel(): string {
  if (timer.status === "running") return "En curso";
  if (timer.status === "paused") return "En pausa";
  return "Sin iniciar";
}

function sheetHtml(): string {
  const elapsed = formatClock(elapsedPaperMs(timer, Date.now()));
  let actions = "";
  if (timer.status === "idle") {
    actions = `<button type="button" class="m3-btn btn-filled" data-paper-action="start">Iniciar</button>`;
  } else if (timer.status === "running") {
    actions = `<button type="button" class="m3-btn btn-tonal" data-paper-action="pause">Pausar</button>
      <button type="button" class="m3-btn btn-filled" data-paper-action="finish">Finalizar</button>`;
  } else {
    actions = `<button type="button" class="m3-btn btn-filled" data-paper-action="resume">Reanudar</button>
      <button type="button" class="m3-btn btn-tonal" data-paper-action="finish">Finalizar</button>`;
  }
  const saved = savedMessage ? `<p class="paper-saved" role="status">${escapeHtml(savedMessage)}</p>` : "";
  return `<div class="paper-sheet">
    <p class="paper-sheet-desc">Cuenta el tiempo que dedicas a leer tu Biblia en papel. Al finalizar se guarda la sesión con su fecha y duración en tus estadísticas.</p>
    <div class="paper-timer" id="paper-timer-display" role="timer" aria-label="Tiempo de lectura en papel">${elapsed}</div>
    <p class="paper-status" id="paper-status">${statusLabel()}</p>
    <div class="paper-actions">${actions}</div>
    ${saved}
  </div>`;
}

function renderSheet(): void {
  if (!sheetOpen) return;
  openSheetView("Leer en papel", sheetHtml(), { click: onSheetClick }, { size: "compact" });
}

function renderSheetIfOpen(): void {
  if (!sheetOpen) return;
  if (!byId("bottom-sheet")?.classList.contains("open")) {
    sheetOpen = false;
    return;
  }
  renderSheet();
}

function onSheetClick(e: MouseEvent): void {
  const btn = (e.target as Element).closest<HTMLElement>("[data-paper-action]");
  if (!btn) return;
  const action = btn.getAttribute("data-paper-action");
  if (action === "start") {
    timer = startPaperTimer(Date.now());
    savedMessage = "";
    startTick();
  } else if (action === "pause") {
    timer = pausePaperTimer(timer, Date.now());
    stopTick();
  } else if (action === "resume") {
    timer = resumePaperTimer(timer, Date.now());
    startTick();
  } else if (action === "finish") {
    void finishSession();
    return;
  } else {
    return;
  }
  renderSheet();
  renderPaperBadge();
}

function startTick(): void {
  if (tickId === null) tickId = window.setInterval(tick, 500);
  tick();
}

function stopTick(): void {
  if (tickId !== null) {
    window.clearInterval(tickId);
    tickId = null;
  }
}

function tick(): void {
  if (timer.status === "idle") return;
  const text = formatClock(elapsedPaperMs(timer, Date.now()));
  const display = byId("paper-timer-display");
  if (display) display.textContent = text;
  renderPaperBadge();
}

async function finishSession(): Promise<void> {
  if (saving) return;
  saving = true;
  const finishedAt = Date.now();
  const { totalMs, session } = finishPaperTimer(timer, finishedAt, newReadingSessionId(finishedAt));
  timer = createPaperTimer();
  stopTick();
  renderPaperBadge();
  if (!session) {
    savedMessage =
      totalMs < PAPER_MIN_SESSION_MS
        ? "La sesión fue demasiado corta (menos de 1 s) y no se guardó."
        : "No se pudo guardar la sesión.";
    saving = false;
    renderSheetIfOpen();
    return;
  }
  try {
    await ensureReadingSessionsLoaded();
    await saveSession(session);
    savedMessage = `Sesión guardada · ${formatDuration(session.readingMs)} · ${formatDayLabel(localDateKey(session.startedAt))}`;
    emit("reading:session-updated", { sessionId: session.id, open: false });
    scheduleStatsRefresh();
  } catch {
    savedMessage = "No se pudo guardar la sesión en este dispositivo.";
  } finally {
    saving = false;
    renderSheetIfOpen();
    renderPaperBadge();
  }
}

export function openPaperSheet(): void {
  savedMessage = "";
  sheetOpen = true;
  renderSheet();
  renderPaperBadge();
}

export function renderPaperBadge(): void {
  const card = byId("home-paper-btn");
  const badge = byId("home-paper-badge");
  if (!card || !badge) return;
  const active = timer.status !== "idle";
  card.classList.toggle("is-active", active);
  if (!active) {
    badge.hidden = true;
    badge.textContent = "";
    card.setAttribute("aria-label", "Leer en papel");
    return;
  }
  const elapsed = formatClock(elapsedPaperMs(timer, Date.now()));
  const prefix = timer.status === "paused" ? "Pausa " : "";
  badge.hidden = false;
  badge.textContent = `${prefix}${elapsed}`;
  card.setAttribute("aria-label", `Leer en papel (${timer.status === "paused" ? "en pausa" : "en curso"} ${elapsed})`);
}

export function initPaperReading(): void {
  renderPaperBadge();
}
