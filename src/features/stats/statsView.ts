/**
 * Vista de Estadísticas: panel editorial M3 Expressive con selector de periodo,
 * indicadores, gráfico diario, calendario de actividad, progreso de planes,
 * distribución lectura/estudio y resumen de libros/capítulos. Sin dependencias
 * externas: barras y heatmap son CSS puro.
 */
import { byId, escapeHtml } from "../../app/data.ts";
import { openSheetView } from "../../app/sheet.ts";
import { openDrawer } from "../../ui/drawer.ts";
import { icon } from "../../ui/icons.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import { preferences } from "../../core/preferences.ts";
import {
  bookNameForFile,
  formatDayLabel,
  formatDuration,
  formatMinutes,
  parseLocalDateKey,
  periodLabel,
  STATS_PERIODS,
  type ActivityCalendar,
  type CalendarCell,
  type DailyPoint,
  type PeriodStats,
  type PlanProgress,
  type StatsPeriod,
} from "../../core/readingStats.ts";
import {
  getActivityCalendar,
  getDailySeries,
  getStatsLoadError,
  getStatsOverview,
} from "../../core/readingStatsService.ts";

export interface StatsViewHandlers {
  onBack: () => void;
  onOpenPlans: () => void;
  canOpenPlans: () => boolean;
}

let handlers: StatsViewHandlers | null = null;
let initialized = false;
let rendered = false;
let selectedPeriod: StatsPeriod = "7d";
let userSelectedPeriod = false;
let calendarYear = new Date().getFullYear();
let calendarMonth = new Date().getMonth() + 1;
let loadToken = 0;
let lastCalendar: ActivityCalendar | null = null;

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];
const WEEKDAY_LETTERS = ["D", "L", "M", "X", "J", "V", "S"];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function shortDate(dateKey: string): string {
  if (preferences.get("app.dateFormat") === "iso") return dateKey;
  const d = parseLocalDateKey(dateKey);
  if (!d) return dateKey;
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
}

function rangeLabel(from: string, to: string): string {
  if (from === to) return formatDayLabel(from);
  const a = parseLocalDateKey(from);
  const b = parseLocalDateKey(to);
  if (a && b && a.getFullYear() === b.getFullYear()) return `${shortDate(from)} – ${shortDate(to)} ${b.getFullYear()}`;
  return `${shortDate(from)} ${a?.getFullYear() ?? ""} – ${shortDate(to)} ${b?.getFullYear() ?? ""}`.trim();
}

function periodTabsHtml(active: StatsPeriod): string {
  return `<div class="stats-periods" role="tablist" aria-label="Periodo de las estadísticas">
    ${STATS_PERIODS.map(
      (p) =>
        `<button type="button" role="tab" class="stats-period-chip${p.id === active ? " is-active" : ""}" data-stats-period="${p.id}" aria-selected="${p.id === active}" aria-pressed="${p.id === active}">${escapeHtml(p.label)}</button>`
    ).join("")}
  </div>`;
}

function metricTileHtml(iconName: string, label: string, value: string, sub: string): string {
  return `<div class="stats-metric">
    <span class="stats-metric-ico">${icon(iconName, { size: 20 })}</span>
    <span class="stats-metric-label">${escapeHtml(label)}</span>
    <span class="stats-metric-value">${escapeHtml(value)}</span>
    <span class="stats-metric-sub">${escapeHtml(sub)}</span>
  </div>`;
}

function activePlans(plans: PlanProgress[]): PlanProgress[] {
  return plans.filter((p) => p.status === "active" || p.status === "paused");
}

function indicatorsHtml(stats: PeriodStats): string {
  const active = activePlans(stats.plansProgress);
  const done = active.reduce((sum, p) => sum + p.done, 0);
  const total = active.reduce((sum, p) => sum + p.total, 0);
  const plansValue = active.length === 0 ? "Sin planes activos" : total > 0 ? `${Math.round((done / total) * 100)}%` : "0%";
  const plansSub = active.length === 0 ? "Crea un plan para seguir tu progreso" : total > 0 ? `${done} de ${total} lecturas` : "Plan sin lecturas programadas";
  const tiles = [
    metricTileHtml("chrome_reader_mode", "Lectura estimada", formatDuration(stats.readingMs), "Tiempo de lectura estimado"),
    metricTileHtml("edit_note", "Tiempo de estudio", formatDuration(stats.studyMs), "Uso de herramientas de estudio"),
    metricTileHtml("history", "Sesiones", String(stats.sessions), "Sesiones de lectura registradas"),
    metricTileHtml(
      "local_library",
      "Días con actividad",
      String(stats.activeDays),
      stats.streakDays > 0 ? `Racha actual: ${stats.streakDays} día(s)` : "Sin racha activa"
    ),
    metricTileHtml("format_quote", "Versículos expuestos", String(stats.versesExposed), "Texto visible, no necesariamente leído"),
    metricTileHtml("menu_book", "Capítulos recorridos", String(stats.chaptersCount), "Capítulos distintos"),
    metricTileHtml("local_library", "Libros consultados", String(stats.booksCount), "Libros distintos"),
    metricTileHtml(
      "timer",
      "Velocidad media",
      stats.avgWpm !== null ? `${Math.round(stats.avgWpm)} ppm` : "Sin datos suficientes",
      "Palabras por minuto estimadas"
    ),
    metricTileHtml("check", "Progreso de planes activos", plansValue, plansSub),
  ];
  return `<section class="stats-section" aria-labelledby="stats-indicators-title">
    <h4 class="stats-section-title" id="stats-indicators-title">Indicadores</h4>
    <div class="stats-metrics">${tiles.join("")}</div>
  </section>`;
}

function distributionHtml(stats: PeriodStats): string {
  const total = stats.readingMs + stats.studyMs;
  if (total <= 0) {
    return `<article class="stats-card m3-card">
      <div class="stats-card-head"><div><h4>Distribución del tiempo</h4><p class="stats-card-sub">Lectura frente a estudio</p></div></div>
      <p class="stats-empty-inline">Sin tiempo registrado en este periodo.</p>
    </article>`;
  }
  const readingPct = Math.round((stats.readingMs / total) * 100);
  const studyPct = 100 - readingPct;
  return `<article class="stats-card m3-card">
    <div class="stats-card-head"><div><h4>Distribución del tiempo</h4><p class="stats-card-sub">Lectura frente a estudio (estimado)</p></div></div>
    <div class="stats-split" role="img" aria-label="Lectura ${readingPct}% y estudio ${studyPct}% del tiempo registrado">
      <span class="stats-split-reading" style="width:${readingPct}%"></span>
      <span class="stats-split-study" style="width:${studyPct}%"></span>
    </div>
    <div class="stats-split-legend">
      <span class="stats-legend-item"><span class="stats-legend-dot is-reading"></span>Lectura · ${formatDuration(stats.readingMs)} (${readingPct}%)</span>
      <span class="stats-legend-item"><span class="stats-legend-dot is-study"></span>Estudio · ${formatDuration(stats.studyMs)} (${studyPct}%)</span>
    </div>
  </article>`;
}

function barLabel(point: DailyPoint, index: number, count: number): string {
  if (count <= 7) {
    const d = parseLocalDateKey(point.date);
    return d ? WEEKDAY_LETTERS[d.getDay()] : "";
  }
  const d = parseLocalDateKey(point.date);
  if (!d) return "";
  const day = d.getDate();
  if (index === 0 || index === count - 1 || day === 1 || day % 5 === 0) return String(day);
  return "";
}

function dailyChartHtml(stats: PeriodStats, series: DailyPoint[]): string {
  let chartSeries = series;
  let note = "";
  if (chartSeries.length > 31) {
    chartSeries = chartSeries.slice(-30);
    note = "Mostrando los últimos 30 días del periodo.";
  }
  const maxTotal = Math.max(1, ...chartSeries.map((d) => d.readingMs + d.studyMs));
  const hasAny = chartSeries.some((d) => d.readingMs + d.studyMs > 0);
  if (!hasAny) {
    return `<article class="stats-card m3-card">
      <div class="stats-card-head"><div><h4>Actividad lectora diaria</h4><p class="stats-card-sub">${escapeHtml(periodLabel(stats.period))}</p></div></div>
      <p class="stats-empty-inline">Sin tiempo de lectura ni estudio registrado en este periodo.</p>
    </article>`;
  }
  const bars = chartSeries
    .map((d, i) => {
      const total = d.readingMs + d.studyMs;
      const height = total > 0 ? Math.max(6, Math.round((total / maxTotal) * 100)) : 3;
      const readingShare = total > 0 ? Math.round((d.readingMs / total) * 100) : 0;
      const studyShare = total > 0 ? 100 - readingShare : 0;
      const label = barLabel(d, i, chartSeries.length);
      const title = `${formatDayLabel(d.date)}: ${formatMinutes(d.readingMs)} de lectura${d.studyMs > 0 ? ` y ${formatMinutes(d.studyMs)} de estudio` : ""}${d.versesExposed > 0 ? ` · ${d.versesExposed} versículos expuestos` : ""}`;
      return `<div class="stats-day-col${total > 0 ? "" : " is-empty"}" title="${escapeHtml(title)}">
        <div class="stats-day-track">
          <div class="stats-day-bar" style="height:${height}%">
            ${readingShare > 0 ? `<span class="stats-day-reading" style="height:${readingShare}%"></span>` : ""}
            ${studyShare > 0 ? `<span class="stats-day-study" style="height:${studyShare}%"></span>` : ""}
          </div>
        </div>
        <span class="stats-day-label">${escapeHtml(label)}</span>
      </div>`;
    })
    .join("");
  return `<article class="stats-card m3-card">
    <div class="stats-card-head"><div><h4>Actividad lectora diaria</h4><p class="stats-card-sub">${escapeHtml(periodLabel(stats.period))} · minutos estimados por día</p></div></div>
    <div class="stats-bars-scroll">
      <div class="stats-bars" role="img" aria-label="Gráfico de actividad lectora diaria del periodo ${escapeHtml(periodLabel(stats.period))}">${bars}</div>
    </div>
    <div class="stats-split-legend stats-chart-legend">
      <span class="stats-legend-item"><span class="stats-legend-dot is-reading"></span>Lectura</span>
      <span class="stats-legend-item"><span class="stats-legend-dot is-study"></span>Estudio</span>
    </div>
    ${note ? `<p class="stats-card-note">${escapeHtml(note)}</p>` : ""}
  </article>`;
}

function calendarCellHtml(cell: CalendarCell): string {
  if (!cell.inMonth) return `<span class="stats-cal-day is-out" aria-hidden="true"></span>`;
  const total = cell.readingMs + cell.studyMs;
  const aria =
    total > 0
      ? `${formatDayLabel(cell.date)}: ${formatMinutes(total)} de actividad estimada${cell.sessions > 0 ? `, ${cell.sessions} sesión(es)` : ""}`
      : `${formatDayLabel(cell.date)}: sin actividad registrada`;
  return `<button type="button" class="stats-cal-day level-${cell.level}${cell.isToday ? " is-today" : ""}" data-stats-day="${cell.date}" aria-label="${escapeHtml(aria)}" title="${escapeHtml(aria)}">${cell.day}</button>`;
}

function calendarHtml(calendar: ActivityCalendar): string {
  const cells = calendar.weeks.flat().map(calendarCellHtml).join("");
  return `<article class="stats-card m3-card">
    <div class="stats-card-head stats-cal-head">
      <div><h4>Calendario de actividad</h4><p class="stats-card-sub">Intensidad estimada por día</p></div>
      <div class="stats-cal-nav">
        <button type="button" class="icon-btn stats-cal-btn" data-stats-cal-nav="-1" aria-label="Mes anterior">${icon("chevron_left", { size: 22 })}</button>
        <span class="stats-cal-month" aria-live="polite">${escapeHtml(calendar.label)}</span>
        <button type="button" class="icon-btn stats-cal-btn" data-stats-cal-nav="1" aria-label="Mes siguiente">${icon("chevron_right", { size: 22 })}</button>
      </div>
    </div>
    <div class="stats-cal-grid" role="grid" aria-label="Calendario de actividad de ${escapeHtml(calendar.label)}">
      ${WEEKDAYS.map((d) => `<span class="stats-cal-weekday" role="columnheader" aria-hidden="true">${d}</span>`).join("")}
      ${cells}
    </div>
    <div class="stats-cal-legend" aria-hidden="true">
      <span>Menos</span>
      ${[0, 1, 2, 3, 4].map((l) => `<span class="stats-cal-swatch level-${l}"></span>`).join("")}
      <span>Más</span>
    </div>
    <p class="stats-card-note">Toca un día para ver su detalle. El color indica tiempo estimado de lectura y estudio.</p>
  </article>`;
}

function plansCardHtml(plans: PlanProgress[], canOpenPlans: boolean): string {
  const active = activePlans(plans);
  const completed = plans.filter((p) => p.status === "completed");
  let body: string;
  if (active.length === 0) {
    body = `<p class="stats-empty-inline">${plans.length === 0 ? "No hay planes activos." : "No hay planes activos en este momento."}</p>`;
  } else {
    body = `<div class="stats-plans">${active
      .map(
        (p) => `<div class="stats-plan-row">
          <div class="stats-plan-top"><span class="stats-plan-name">${escapeHtml(p.name)}</span><span class="stats-plan-pct">${p.percent}%</span></div>
          <div class="stats-plan-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.percent}" aria-label="Progreso de ${escapeHtml(p.name)}"><span style="width:${p.percent}%"></span></div>
          <div class="stats-plan-meta"><span>${p.done} de ${p.total} lecturas</span><span class="stats-plan-status is-${p.status}">${p.status === "active" ? "Activo" : "Pausado"}</span></div>
        </div>`
      )
      .join("")}</div>`;
  }
  const completedLine = completed.length > 0 ? `<p class="stats-plans-completed">${completed.length} plan(es) completado(s).</p>` : "";
  const button = canOpenPlans
    ? `<button type="button" class="m3-btn btn-tonal stats-plans-btn" data-stats-open-plans>${plans.length === 0 ? "Crear plan de lectura" : "Abrir planes de lectura"}</button>`
    : "";
  return `<article class="stats-card m3-card">
    <div class="stats-card-head"><div><h4>Progreso de planes</h4><p class="stats-card-sub">Lecturas completadas sobre las programadas</p></div></div>
    ${body}${completedLine}${button}
  </article>`;
}

function booksCardHtml(stats: PeriodStats): string {
  if (stats.books.length === 0) {
    return `<article class="stats-card m3-card">
      <div class="stats-card-head"><div><h4>Libros y capítulos</h4><p class="stats-card-sub">Capítulos distintos recorridos</p></div></div>
      <p class="stats-empty-inline">Aún no hay capítulos recorridos en este periodo.</p>
    </article>`;
  }
  const rows = stats.books
    .map((b) => {
      const name = b.bookName || bookNameForFile(b.bookFile) || `Libro ${b.bookFile}`;
      const chapterNumbers = (b.chapters ?? [])
        .map((ch) => Number(ch.split(":")[1]))
        .filter((n) => Number.isFinite(n) && n > 0);
      const chips = chapterNumbers.slice(0, 12).map((n) => `<span class="stats-chapter-chip">${n}</span>`).join("");
      const more = chapterNumbers.length > 12 ? `<span class="stats-chapter-more">+${chapterNumbers.length - 12}</span>` : "";
      return `<div class="stats-book-row">
        <div class="stats-book-top"><span class="stats-book-name">${escapeHtml(name)}</span><span class="stats-book-count">${b.chaptersCount} capítulo(s)</span></div>
        ${chapterNumbers.length > 0 ? `<div class="stats-book-chapters" aria-label="Capítulos de ${escapeHtml(name)}">${chips}${more}</div>` : ""}
      </div>`;
    })
    .join("");
  return `<article class="stats-card m3-card">
    <div class="stats-card-head"><div><h4>Libros y capítulos</h4><p class="stats-card-sub">Capítulos distintos recorridos en el periodo</p></div></div>
    <div class="stats-books">${rows}</div>
  </article>`;
}

function emptyCardHtml(): string {
  return `<div class="stats-empty m3-card" role="status">
    <div class="stats-empty-ico">${icon("bar_chart", { size: 30 })}</div>
    <h4>Aún no hay actividad de lectura</h4>
    <p>Cuando leas en la vista Lectura, el detector registrará tu actividad y aquí verás estimaciones por periodo. No se muestran cifras hasta que existan datos reales.</p>
  </div>`;
}

function errorCardHtml(message: string): string {
  return `<div class="stats-error m3-card" role="alert">
    <div class="stats-empty-ico">${icon("info", { size: 28 })}</div>
    <h4>No se pudieron cargar las estadísticas</h4>
    <p>${escapeHtml(message)}</p>
    <button type="button" class="m3-btn btn-tonal" data-stats-retry>Reintentar</button>
  </div>`;
}

function renderStats(scroll: HTMLElement, stats: PeriodStats, series: DailyPoint[], calendar: ActivityCalendar): void {
  lastCalendar = calendar;
  const loadError = getStatsLoadError();
  const hasPlans = stats.plansProgress.length > 0;
  const canOpenPlans = !!handlers?.canOpenPlans();
  const sections: string[] = [];
  sections.push(`<article class="stats-hero">
    <p class="stats-kicker">${icon("bar_chart", { size: 18 })}<span>Actividad de lectura</span></p>
    <h3 class="stats-hero-title">${escapeHtml(periodLabel(stats.period))}</h3>
    <p class="stats-hero-range">${escapeHtml(rangeLabel(stats.from, stats.to))}</p>
    <p class="stats-hero-note">Estimaciones basadas en la actividad detectada en este dispositivo.</p>
  </article>`);
  sections.push(periodTabsHtml(stats.period));
  if (loadError) {
    sections.push(`<div class="stats-error-banner" role="alert">${icon("info", { size: 18 })}<span>No se pudieron leer algunos datos locales; se muestran solo los disponibles.</span></div>`);
  }
  if (!stats.hasData) {
    sections.push(loadError ? errorCardHtml(loadError) : emptyCardHtml());
  } else {
    if (preferences.get("stats.showIndicators")) sections.push(indicatorsHtml(stats));
    if (preferences.get("stats.showDistribution")) sections.push(distributionHtml(stats));
    if (preferences.get("stats.showDailyChart")) sections.push(dailyChartHtml(stats, series));
    if (preferences.get("stats.showCalendar")) sections.push(calendarHtml(calendar));
  }
  if ((hasPlans || canOpenPlans) && preferences.get("stats.showPlans")) sections.push(plansCardHtml(stats.plansProgress, canOpenPlans));
  if (stats.hasData && preferences.get("stats.showBooks")) sections.push(booksCardHtml(stats));
  sections.push(`<p class="stats-disclaimer">Las cifras son estimaciones basadas en la actividad detectada; no son mediciones exactas. «Versículos expuestos» indica texto visible en pantalla, no necesariamente leído por completo.</p>`);
  scroll.innerHTML = `<div class="stats-content">${sections.join("")}</div>`;
}

function renderError(scroll: HTMLElement, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  scroll.innerHTML = `<div class="stats-content">
    ${periodTabsHtml(selectedPeriod)}
    ${errorCardHtml(message || "Error desconocido")}
  </div>`;
}

function openDaySheet(date: string): void {
  const cell = lastCalendar?.weeks.flat().find((c) => c.date === date);
  if (!cell) return;
  const total = cell.readingMs + cell.studyMs;
  const rows: [string, string][] = [
    ["Lectura estimada", formatDuration(cell.readingMs)],
    ["Estudio", formatDuration(cell.studyMs)],
    ["Sesiones", String(cell.sessions)],
    ["Versículos expuestos", String(cell.versesExposed)],
    ["Palabras expuestas", String(cell.wordsExposed)],
  ];
  const html = `${
    total > 0
      ? ""
      : `<p class="sheet-placeholder">Sin actividad de lectura registrada este día.</p>`
  }
  <div class="diag-list">${rows
    .map(([k, v]) => `<div class="diag-row"><span>${escapeHtml(k)}</span><span>${escapeHtml(v)}</span></div>`)
    .join("")}</div>
  <p class="sheet-placeholder stats-sheet-note">Estimación basada en la actividad detectada; no es una medición exacta.</p>`;
  openSheetView(formatDayLabel(date), html, undefined, { size: "compact" });
}

export async function refreshStatsView(showSkeleton = false): Promise<void> {
  if (!initialized) return;
  const scroll = byId("stats-scroll");
  if (!scroll) return;
  const keepScroll = scroll.scrollTop;
  const token = ++loadToken;
  if (showSkeleton || !scroll.querySelector(".stats-content")) {
    scroll.innerHTML = `<div class="stats-loading">${skeletonHtml("list", 6)}</div>`;
    scroll.setAttribute("aria-busy", "true");
  }
  try {
    const now = new Date();
    const [overview, series, calendar] = await Promise.all([
      getStatsOverview(selectedPeriod, now),
      getDailySeries(selectedPeriod, now),
      getActivityCalendar(calendarYear, calendarMonth, now),
    ]);
    if (token !== loadToken) return;
    scroll.removeAttribute("aria-busy");
    renderStats(scroll, overview, series, calendar);
    scroll.scrollTop = keepScroll;
    rendered = true;
  } catch (err) {
    if (token !== loadToken) return;
    scroll.removeAttribute("aria-busy");
    renderError(scroll, err);
  }
}

export function showStatsView(): void {
  if (!initialized) return;
  if (!userSelectedPeriod) {
    const prefPeriod = preferences.get("stats.defaultPeriod") as StatsPeriod;
    if (STATS_PERIODS.some((p) => p.id === prefPeriod)) selectedPeriod = prefPeriod;
  }
  userSelectedPeriod = false;
  void refreshStatsView(!rendered);
}

export function hideStatsView(): void {
  loadToken += 1;
}

export function initStatsView(h: StatsViewHandlers): void {
  if (initialized) return;
  handlers = h;
  initialized = true;
  byId("stats-back-btn")?.addEventListener("click", () => h.onBack());
  byId("stats-menu-btn")?.addEventListener("click", () => openDrawer());
  const scroll = byId("stats-scroll");
  if (!scroll) return;
  scroll.addEventListener("click", (e) => {
    const target = e.target as Element;
    const periodBtn = target.closest<HTMLElement>("[data-stats-period]");
    if (periodBtn) {
      const value = periodBtn.getAttribute("data-stats-period") as StatsPeriod | null;
      if (value && STATS_PERIODS.some((p) => p.id === value)) {
        selectedPeriod = value;
        userSelectedPeriod = true;
        void refreshStatsView();
      }
      return;
    }
    const calNav = target.closest<HTMLElement>("[data-stats-cal-nav]");
    if (calNav) {
      const delta = Number(calNav.getAttribute("data-stats-cal-nav")) || 0;
      const next = new Date(calendarYear, calendarMonth - 1 + delta, 1);
      calendarYear = next.getFullYear();
      calendarMonth = next.getMonth() + 1;
      void refreshStatsView();
      return;
    }
    const dayBtn = target.closest<HTMLElement>("[data-stats-day]");
    if (dayBtn) {
      const date = dayBtn.getAttribute("data-stats-day");
      if (date) openDaySheet(date);
      return;
    }
    if (target.closest("[data-stats-open-plans]")) {
      handlers?.onOpenPlans();
      return;
    }
    if (target.closest("[data-stats-retry]")) {
      void refreshStatsView(true);
    }
  });
}
