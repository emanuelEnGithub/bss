import { byId, escapeHtml } from "../../app/data.ts";
import { getLastRead } from "../../app/prefs.ts";
import { hasAction, runAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { openSheetView } from "../../app/sheet.ts";
import { buildStreakWeek, greetingForDate, type StreakDay } from "../../core/homeDashboard.ts";
import { localDateKey } from "../../core/readingStats.ts";
import { getDailySeries, getHomeSummary } from "../../core/readingStatsService.ts";
import { icon } from "../../ui/icons.ts";

/** Sin sistema de cuentas todavía: nombre local mostrado en el saludo. */
const PROFILE_NAME = "Emanuel";

let streakToken = 0;

export function renderGreeting(date: Date = new Date()): void {
  const el = byId("home-greeting");
  if (!el) return;
  el.textContent = `${greetingForDate(date)}, ${PROFILE_NAME}`;
}

export function resumeLabel(): string {
  const last = getLastRead();
  return last ? `${last.bookName} ${last.chapter}` : "Génesis 1";
}

export function renderResumeButton(): void {
  const btn = byId("home-resume-btn");
  const label = byId("home-resume-label");
  const text = resumeLabel();
  if (label) label.textContent = text;
  if (btn) btn.setAttribute("aria-label", `Reanudar lectura: ${text}`);
}

export function resumeReading(): void {
  const last = getLastRead();
  if (last) void runAction("reading:open", last.file, last.chapter);
  else void runAction("reading:open", "01", 1);
}

function applyStreak(days: number, week: StreakDay[], note: string): void {
  const numberEl = byId("streak-number");
  const unitEl = byId("streak-unit");
  const subEl = byId("streak-sub");
  const weekEl = byId("streak-week");
  if (numberEl) numberEl.textContent = String(days);
  if (unitEl) unitEl.textContent = days === 1 ? "DÍA DE RACHA" : "DÍAS DE RACHA";
  if (subEl) subEl.textContent = note;
  if (!weekEl) return;
  const activeCount = week.filter((d) => d.active).length;
  weekEl.setAttribute(
    "aria-label",
    `Últimos 7 días: ${activeCount} de 7 con actividad de lectura`
  );
  weekEl.innerHTML = week
    .map(
      (d) =>
        `<span class="streak-day ${d.active ? "is-done" : "is-pending"}" data-day="${escapeHtml(d.date)}" data-active="${
          d.active ? "true" : "false"
        }" title="${escapeHtml(d.label)} ${escapeHtml(d.date)}: ${d.active ? "con lectura" : "sin actividad"}" aria-hidden="true"></span>`
    )
    .join("");
}

export async function renderStreakCard(): Promise<void> {
  const token = ++streakToken;
  if (!byId("streak-week")) return;
  const now = new Date();
  try {
    const [summary, series] = await Promise.all([getHomeSummary(now), getDailySeries("7d", now)]);
    if (token !== streakToken) return;
    const week = buildStreakWeek(series, localDateKey(now));
    const activeCount = week.filter((d) => d.active).length;
    const note =
      summary.streakDays > 0
        ? `Últimos 7 días: ${activeCount} con actividad`
        : "Sin actividad de lectura todavía";
    applyStreak(summary.streakDays, week, note);
  } catch {
    if (token !== streakToken) return;
    applyStreak(0, buildStreakWeek([], localDateKey(now)), "No se pudo cargar la actividad");
  }
}

export function openListenSheet(): void {
  if (hasAction("audio:open")) {
    void runAction("audio:open");
    return;
  }
  openSheetView(
    "Escuchar",
    `<div class="resource-soon" role="status">
      <span class="soon-badge">Próximamente</span>
      <p class="sheet-placeholder">La reproducción de audio bíblico aún no está disponible en esta versión.</p>
      <p class="sheet-placeholder">No hay un módulo de audio conectado todavía; cuando exista, este acceso abrirá el reproductor.</p>
    </div>`,
    undefined,
    { size: "compact" }
  );
}

export function initDashboard(): void {
  byId("home-listen-btn")?.addEventListener("click", () => openListenSheet());
  byId("home-resume-btn")?.addEventListener("click", () => resumeReading());
  byId("streak-expand-btn")?.addEventListener("click", () => {
    if (hasAction("stats:open")) runAction("stats:open");
    else showView("stats");
  });
  const expand = byId("streak-expand-btn");
  if (expand) expand.innerHTML = icon("open_in_new", { size: 20 });
}
