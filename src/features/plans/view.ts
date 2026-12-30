/**
 * Vista Planes de lectura (view-planes): lista de planes, detalle con lecturas
 * agrupadas (hoy, atrasadas, próximas, completadas), calendario mensual con
 * cumplimiento del plan y actividad lectora del detector separados, y acciones
 * de pausar/reanudar/editar/eliminar/añadir lectura.
 */
import { byId, escapeHtml } from "../../app/data.ts";
import { closeLayerFromUi, layerStack } from "../../app/history.ts";
import { hasAction, runAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { state } from "../../app/state.ts";
import { icon } from "../../ui/icons.ts";
import { skeletonHtml } from "../../ui/skeleton.ts";
import {
  formatDayLong,
  formatDayShort,
  formatDayWithWeekday,
  formatMonthLabel,
  getPlanProgress,
  nextReading,
  PLAN_TEMPLATES,
  todayKey,
  type MonthView,
  type ReadingPlan,
  type ReadingPlanItem,
} from "../../core/readingPlans.ts";
import {
  deletePlan,
  deletePlanItem,
  ensureReadingPlansLoaded,
  getMonthViewFor,
  getPlan,
  getPlanItem,
  isReadingPlansLoaded,
  listPlanItems,
  listPlans,
  pausePlan,
  resumePlan,
  togglePlanItem,
} from "../../core/readingPlanStore.ts";
import {
  bindPlansView,
  currentRoute,
  popRoute,
  pushRoute,
  replaceTopRoute,
  resetRoutes,
  routeDepth,
  unwindPlansLayers,
  type PlanSection,
} from "./stack.ts";
import { readingRowHtml } from "./rows.ts";
import {
  defaultReadingDate,
  openConfirmSheet,
  openCreatePlanSheet,
  openDaySheet,
  openEditPlanSheet,
  openReadingSheet,
} from "./sheets.ts";
import { dayStatusLabel, formatDateRange, planStatusLabel } from "./format.ts";
import { preferences } from "../../core/preferences.ts";

export interface PlansOpenOptions {
  planId?: string;
  section?: PlanSection;
  create?: boolean;
  templateId?: string;
  focus?: "overdue";
}

let renderToken = 0;
let calendarToken = 0;
let calMonth: { year: number; month: number } | null = null;

function todayCalMonth(): { year: number; month: number } {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function scrollHost(): HTMLElement | null {
  return byId("plans-scroll");
}

function resetScroll(): void {
  const host = scrollHost();
  if (host) host.scrollTop = 0;
}

/* ---------- Navegación interna ---------- */

function navigate(route: Parameters<typeof pushRoute>[0]): void {
  pushRoute(route);
  renderPlans(true);
}

function openDetail(planId: string, section: PlanSection = "readings"): void {
  if (state.currentView !== "planes") {
    showPlans({ planId, section });
    return;
  }
  const current = currentRoute();
  if (current.name === "detail" && current.planId === planId) {
    if (current.section !== section) {
      replaceTopRoute({ ...current, section });
      renderPlans();
    }
    return;
  }
  navigate({ name: "detail", planId, section });
}

function goToList(): void {
  if (layerStack.peek()?.layer === "plans") {
    history.back();
    return;
  }
  popRoute();
  renderPlans(true);
}

function goBack(): void {
  if (layerStack.peek()?.layer === "plans") {
    history.back();
    return;
  }
  if (routeDepth() > 1) {
    popRoute();
    renderPlans(true);
    return;
  }
  if (layerStack.peek()?.layer === "view") {
    history.back();
    return;
  }
  showView("home");
}

export function handlePlansBack(): void {
  popRoute();
  renderPlans();
}

export function onPlansViewShow(): void {
  renderPlans();
}

export function onPlansViewHide(): void {
  unwindPlansLayers();
  resetRoutes();
  renderToken += 1;
}

export function showPlans(opts: PlansOpenOptions = {}): void {
  void (async () => {
    await ensureReadingPlansLoaded();
    const entering = state.currentView !== "planes";
    if (entering) {
      resetRoutes();
      calMonth = null;
      showView("planes");
      resetScroll();
    }
    if (opts.planId && getPlan(opts.planId)) {
      const route = currentRoute();
      if (route.name === "detail" && route.planId === opts.planId) {
        if (route.section !== (opts.section ?? "readings")) {
          replaceTopRoute({ ...route, section: opts.section ?? "readings" });
          renderPlans();
        }
      } else {
        navigate({ name: "detail", planId: opts.planId, section: opts.section ?? "readings" });
      }
      if (opts.focus === "overdue") {
        window.setTimeout(() => {
          const target = byId("plans-overdue-section");
          if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 60);
      }
    } else if (opts.create) {
      renderPlans();
      await openCreatePlanSheet({ templateId: opts.templateId });
    } else {
      renderPlans();
    }
  })().catch((err) => console.error(err));
}

/* ---------- Render principal ---------- */

export function renderPlans(reset = false): void {
  const host = scrollHost();
  const titleEl = byId("plans-view-title");
  const newBtn = byId<HTMLButtonElement>("plans-new-btn");
  if (!host) return;
  const token = ++renderToken;
  if (!isReadingPlansLoaded()) {
    if (titleEl) titleEl.textContent = "Planes de lectura";
    if (newBtn) newBtn.hidden = true;
    host.innerHTML = skeletonHtml("list", 4);
    void ensureReadingPlansLoaded().then(() => {
      if (token === renderToken && state.currentView === "planes") renderPlans();
    });
    return;
  }
  const route = currentRoute();
  if (route.name === "list") {
    if (titleEl) titleEl.textContent = "Planes de lectura";
    if (newBtn) newBtn.hidden = false;
    host.innerHTML = renderListView();
    if (reset) resetScroll();
    return;
  }
  const plan = getPlan(route.planId);
  if (!plan) {
    popRoute();
    renderPlans(true);
    return;
  }
  if (titleEl) titleEl.textContent = plan.name;
  if (newBtn) newBtn.hidden = false;
  host.innerHTML = renderDetailView(plan, route.section);
  if (reset) resetScroll();
  if (route.section === "calendar") void hydrateCalendar(plan.id, token);
}

function planNextText(plan: ReadingPlan, items: ReadingPlanItem[], today: string): string {
  const next = nextReading(plan, items, today);
  if (!next) return plan.status === "completed" ? "Todas las lecturas completadas" : "Sin lecturas programadas";
  if (next.date === today) return `Hoy: ${next.label}`;
  if (next.date < today && plan.status === "active") return `Atrasada: ${next.label} (${formatDayShort(next.date)})`;
  return `Próxima: ${next.label} (${formatDayShort(next.date)})`;
}

function planCardHtml(plan: ReadingPlan, items: ReadingPlanItem[], today: string): string {
  const prog = getPlanProgress(plan, items, today);
  return `<button type="button" class="plan-card m3-card pressable" data-plan-open="${escapeHtml(plan.id)}" aria-label="Abrir plan ${escapeHtml(plan.name)}">
    <div class="plan-card-top">
      <span class="plan-card-name">${escapeHtml(plan.name)}</span>
      <span class="plan-badge plan-badge-${plan.status}">${escapeHtml(planStatusLabel(plan.status))}</span>
    </div>
    ${plan.description ? `<span class="plan-card-desc">${escapeHtml(plan.description)}</span>` : ""}
    <div class="plan-progress-row">
      <div class="plan-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.percent}" aria-label="Progreso de ${escapeHtml(plan.name)}"><div class="plan-progress-bar" style="width:${prog.percent}%"></div></div>
      <span class="plan-progress-text">${prog.done} de ${prog.total} · ${prog.percent}%</span>
    </div>
    <span class="plan-card-next">${escapeHtml(planNextText(plan, items, today))}</span>
    ${prog.overdue > 0 ? `<span class="plan-card-overdue">${icon("info", { size: 16 })}<span>${prog.overdue} ${prog.overdue === 1 ? "lectura atrasada" : "lecturas atrasadas"}</span></span>` : ""}
  </button>`;
}

function renderListView(): string {
  const today = todayKey();
  const plans = listPlans();
  const items = listPlanItems();
  const active = plans.filter((p) => p.status === "active");
  const paused = plans.filter((p) => p.status === "paused");
  const completed = plans.filter((p) => p.status === "completed");
  const sections: string[] = [];
  if (plans.length === 0) {
    sections.push(`<section class="plans-empty m3-card">
      <div class="plans-empty-ico">${icon("event_note", { size: 30 })}</div>
      <h3>Aún no tienes planes de lectura</h3>
      <p>Crea un plan con una plantilla o programa tus propias lecturas por día y sigue tu progreso.</p>
      <button type="button" class="m3-btn btn-filled plan-empty-cta" data-plan-action="new">${icon("add", { size: 18 })}<span>Crear plan de lectura</span></button>
    </section>`);
  }
  if (active.length > 0) {
    sections.push(`<section class="plans-section"><h3 class="plans-section-title">Activos</h3><div class="plans-cards">${active
      .map((p) => planCardHtml(p, items, today))
      .join("")}</div></section>`);
  }
  if (paused.length > 0) {
    sections.push(`<section class="plans-section"><h3 class="plans-section-title">En pausa</h3><div class="plans-cards">${paused
      .map((p) => planCardHtml(p, items, today))
      .join("")}</div></section>`);
  }
  if (completed.length > 0) {
    sections.push(`<section class="plans-section"><h3 class="plans-section-title">Completados</h3><div class="plans-cards">${completed
      .map((p) => planCardHtml(p, items, today))
      .join("")}</div></section>`);
  }
  sections.push(`<section class="plans-section"><h3 class="plans-section-title">Plantillas</h3><div class="plans-templates">${PLAN_TEMPLATES.map(
    (t) => `<button type="button" class="plan-template-card" data-plan-template-quick="${escapeHtml(t.id)}" aria-label="Crear plan con la plantilla ${escapeHtml(t.name)}">
      <span class="plan-template-name">${escapeHtml(t.name)}</span>
      <span class="plan-template-desc">${escapeHtml(t.description)}</span>
      <span class="plan-template-meta">${t.durationDays} días</span>
    </button>`
  ).join("")}</div></section>`);
  return sections.join("");
}

function groupByDate(items: ReadingPlanItem[]): [string, ReadingPlanItem[]][] {
  const map = new Map<string, ReadingPlanItem[]>();
  for (const item of items) {
    const list = map.get(item.date);
    if (list) list.push(item);
    else map.set(item.date, [item]);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function readingsSectionHtml(plan: ReadingPlan, today: string): string {
  const items = listPlanItems(plan.id);
  const prog = getPlanProgress(plan, items, today);
  const overdue = plan.status === "active" ? items.filter((i) => i.status === "pending" && i.date < today) : [];
  const todayItems = items.filter((i) => i.date === today);
  const upcoming = items.filter((i) => i.status === "pending" && i.date > today);
  const doneItems = items.filter((i) => i.status === "done").sort((a, b) => b.date.localeCompare(a.date) || a.order - b.order);
  const rowOpts = { planStatus: plan.status, today };
  const parts: string[] = [];
  if (prog.total === 0) {
    parts.push(`<section class="plans-section"><div class="plan-empty-inline">Este plan todavía no tiene lecturas programadas.</div>
      <button type="button" class="m3-btn btn-tonal plan-add-row" data-plan-action="add-reading">${icon("add", { size: 18 })}<span>Añadir lectura</span></button></section>`);
    return parts.join("");
  }
  if (overdue.length > 0) {
    parts.push(`<section class="plans-section" id="plans-overdue-section">
      <h3 class="plans-section-title">Atrasadas <span class="plans-count">${overdue.length}</span></h3>
      <div class="reading-list">${overdue.map((i) => readingRowHtml(i, rowOpts)).join("")}</div>
    </section>`);
  }
  parts.push(`<section class="plans-section">
    <h3 class="plans-section-title">Hoy · ${escapeHtml(formatDayShort(today))} <span class="plans-count">${prog.todayDone} de ${prog.todayTotal}</span></h3>
    ${todayItems.length > 0 ? `<div class="reading-list">${todayItems.map((i) => readingRowHtml(i, rowOpts)).join("")}</div>` : `<div class="plan-empty-inline">No hay lecturas programadas para hoy.</div>`}
  </section>`);
  if (upcoming.length > 0) {
    const groups = groupByDate(upcoming);
    parts.push(`<section class="plans-section">
      <h3 class="plans-section-title">Próximas</h3>
      ${groups
        .map(
          ([date, list]) => `<div class="plan-date-group">
            <div class="plan-date-head">${escapeHtml(formatDayWithWeekday(date))}</div>
            <div class="reading-list">${list.map((i) => readingRowHtml(i, rowOpts)).join("")}</div>
          </div>`
        )
        .join("")}
    </section>`);
  }
  if (doneItems.length > 0) {
    parts.push(`<section class="plans-section">
      <h3 class="plans-section-title">Completadas <span class="plans-count">${doneItems.length}</span></h3>
      <div class="reading-list">${doneItems.map((i) => readingRowHtml(i, rowOpts)).join("")}</div>
    </section>`);
  }
  parts.push(`<div class="plans-section plan-add-wrap"><button type="button" class="m3-btn btn-tonal plan-add-row" data-plan-action="add-reading">${icon("add", { size: 18 })}<span>Añadir lectura</span></button></div>`);
  return parts.join("");
}

function calendarSectionHtml(): string {
  if (!calMonth) calMonth = todayCalMonth();
  return `<section class="plans-section plans-calendar-section">
    <div class="plans-calendar m3-card" id="plans-calendar">
      <div class="cal-head">
        <button type="button" class="cal-nav" data-cal-prev="1" aria-label="Mes anterior">${icon("chevron_left")}</button>
        <div class="cal-title" id="cal-title">${escapeHtml(formatMonthLabel(calMonth.year, calMonth.month))}</div>
        <button type="button" class="cal-nav" data-cal-next="1" aria-label="Mes siguiente">${icon("chevron_right")}</button>
      </div>
      <div class="cal-body" id="cal-body">${skeletonHtml("list", 3)}</div>
      <button type="button" class="cal-today-btn" data-cal-today="1">Ir a hoy</button>
    </div>
    <div class="cal-legend" aria-label="Leyenda del calendario">
      <div class="cal-legend-row">
        <span class="cal-legend-title">Cumplimiento del plan</span>
        <span class="cal-legend-item"><span class="cal-swatch cal-swatch-done"></span>Completado</span>
        <span class="cal-legend-item"><span class="cal-swatch cal-swatch-partial"></span>Parcial</span>
        <span class="cal-legend-item"><span class="cal-swatch cal-swatch-pending"></span>Pendiente</span>
        <span class="cal-legend-item"><span class="cal-swatch cal-swatch-overdue"></span>Atrasado</span>
        <span class="cal-legend-item"><span class="cal-swatch cal-swatch-none"></span>Sin lecturas</span>
      </div>
      <div class="cal-legend-row">
        <span class="cal-legend-title">Actividad lectora real</span>
        <span class="cal-legend-item"><span class="cal-activity-dot cal-legend-dot"></span>Actividad registrada por el detector</span>
      </div>
      <p class="cal-legend-note">El cumplimiento se marca manualmente en cada lectura. El punto indica actividad estimada por el detector; son indicadores independientes.</p>
    </div>
  </section>`;
}

function renderDetailView(plan: ReadingPlan, section: PlanSection): string {
  const today = todayKey();
  const items = listPlanItems(plan.id);
  const prog = getPlanProgress(plan, items, today);
  const hero = `<section class="plan-hero">
    <div class="plan-hero-top">
      <span class="plan-badge plan-badge-${plan.status}">${escapeHtml(planStatusLabel(plan.status))}</span>
      <span class="plan-hero-dates">${escapeHtml(formatDateRange(plan))}</span>
    </div>
    <h3 class="plan-hero-name">${escapeHtml(plan.name)}</h3>
    ${plan.description ? `<p class="plan-hero-desc">${escapeHtml(plan.description)}</p>` : ""}
    <div class="plan-hero-progress">
      <div class="plan-hero-percent">${prog.percent}%</div>
      <div class="plan-hero-progress-main">
        <div class="plan-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.percent}" aria-label="Progreso total del plan"><div class="plan-progress-bar" style="width:${prog.percent}%"></div></div>
        <div class="plan-hero-counts"><span>${prog.done} de ${prog.total} lecturas</span><span>Hoy: ${prog.todayDone} de ${prog.todayTotal}</span></div>
      </div>
    </div>
    <p class="plan-hero-next">${escapeHtml(planNextText(plan, items, today))}</p>
    <div class="plan-hero-actions">
      ${plan.status === "active" ? `<button type="button" class="m3-btn btn-tonal plan-action-btn" data-plan-action="pause">${icon("timer", { size: 18 })}<span>Pausar</span></button>` : ""}
      ${plan.status === "paused" ? `<button type="button" class="m3-btn btn-filled plan-action-btn" data-plan-action="resume">${icon("bookmark", { size: 18 })}<span>Reanudar</span></button>` : ""}
      <button type="button" class="m3-btn btn-tonal plan-action-btn" data-plan-action="edit">${icon("edit", { size: 18 })}<span>Editar</span></button>
      <button type="button" class="m3-btn btn-text plan-action-btn plan-action-danger" data-plan-action="delete">${icon("delete", { size: 18 })}<span>Eliminar</span></button>
    </div>
  </section>`;
  const tabs = `<div class="plan-segment plan-segment-detail" role="tablist" aria-label="Secciones del plan">
    <button type="button" class="plan-segment-btn${section === "readings" ? " is-active" : ""}" role="tab" aria-selected="${section === "readings"}" data-plan-section="readings">Lecturas</button>
    <button type="button" class="plan-segment-btn${section === "calendar" ? " is-active" : ""}" role="tab" aria-selected="${section === "calendar"}" data-plan-section="calendar">Calendario</button>
  </div>`;
  const content = section === "calendar" ? calendarSectionHtml() : readingsSectionHtml(plan, today);
  return `${hero}${tabs}${content}`;
}

/* ---------- Calendario ---------- */

function calendarGridHtml(view: MonthView): string {
  const weekdays = preferences.get("plans.firstDayOfWeek") === 0 ? ["D", "L", "M", "X", "J", "V", "S"] : ["L", "M", "X", "J", "V", "S", "D"];
  const head = `<div class="cal-weekdays" aria-hidden="true">${weekdays
    .map((d) => `<span class="cal-weekday">${d}</span>`)
    .join("")}</div>`;
  const cells = view.weeks
    .flat()
    .map((cell) => {
      if (!cell) return `<span class="cal-day cal-day-blank" aria-hidden="true"></span>`;
      const parts = [formatDayLong(cell.date)];
      if (cell.total > 0) parts.push(`${dayStatusLabel(cell.status).toLowerCase()} (${cell.done} de ${cell.total} lecturas)`);
      else parts.push("sin lecturas programadas");
      if (cell.activity.hasActivity) parts.push("actividad lectora registrada");
      return `<button type="button" class="cal-day cal-${cell.status}${cell.isToday ? " is-today" : ""}" data-cal-day="${cell.date}" aria-label="${escapeHtml(parts.join(", "))}">
        <span class="cal-num">${cell.day}</span>
        ${cell.activity.hasActivity ? `<span class="cal-activity-dot" aria-hidden="true"></span>` : ""}
      </button>`;
    })
    .join("");
  return `${head}<div class="cal-grid" role="group" aria-label="${escapeHtml(view.label)}">${cells}</div>`;
}

async function hydrateCalendar(planId: string, token: number): Promise<void> {
  if (!calMonth) return;
  const { year, month } = calMonth;
  const myToken = ++calendarToken;
  try {
    const view = await getMonthViewFor(year, month, planId, undefined, preferences.get("plans.firstDayOfWeek"));
    if (token !== renderToken || myToken !== calendarToken || state.currentView !== "planes") return;
    const body = byId("cal-body");
    if (!body) return;
    body.innerHTML = calendarGridHtml(view);
    const title = byId("cal-title");
    if (title) title.textContent = view.label;
  } catch (err) {
    console.error(err);
    const body = byId("cal-body");
    if (body) body.innerHTML = `<p class="plan-empty-inline">No se pudo cargar el calendario.</p>`;
  }
}

function shiftCalendarMonth(delta: number): void {
  if (!calMonth) calMonth = todayCalMonth();
  const d = new Date(calMonth.year, calMonth.month + delta, 1);
  calMonth = { year: d.getFullYear(), month: d.getMonth() };
  const title = byId("cal-title");
  if (title) title.textContent = formatMonthLabel(calMonth.year, calMonth.month);
  const body = byId("cal-body");
  if (body) body.innerHTML = skeletonHtml("list", 3);
  const route = currentRoute();
  if (route.name === "detail") void hydrateCalendar(route.planId, renderToken);
}

/* ---------- Eventos ---------- */

function readPassage(item: ReadingPlanItem): void {
  // Cierra las capas internas de Planes antes de cambiar a Lectura (mismo patrón que closeSheet + reading:open).
  while (layerStack.peek()?.layer === "plans") {
    closeLayerFromUi("plans");
    if (routeDepth() > 1) popRoute();
  }
  if (hasAction("reading:open")) void runAction("reading:open", item.bookFile, item.chapter, item.startVerse ?? null);
}

function onScrollClick(e: MouseEvent): void {
  const target = e.target as Element;
  const route = currentRoute();
  const plan = route.name === "detail" ? getPlan(route.planId) : undefined;

  const openBtn = target.closest<HTMLElement>("[data-plan-open]");
  if (openBtn) {
    const id = openBtn.getAttribute("data-plan-open") || "";
    if (getPlan(id)) openDetail(id, "readings");
    return;
  }
  const quick = target.closest<HTMLElement>("[data-plan-template-quick]");
  if (quick) {
    void openCreatePlanSheet({ templateId: quick.getAttribute("data-plan-template-quick") || undefined });
    return;
  }
  const sectionBtn = target.closest<HTMLElement>("[data-plan-section]");
  if (sectionBtn && route.name === "detail") {
    const section = sectionBtn.getAttribute("data-plan-section") as PlanSection;
    if (section && section !== route.section) {
      replaceTopRoute({ ...route, section });
      renderPlans();
    }
    return;
  }
  const actionBtn = target.closest<HTMLElement>("[data-plan-action]");
  if (actionBtn) {
    const action = actionBtn.getAttribute("data-plan-action") || "";
    if (action === "new") {
      void openCreatePlanSheet();
      return;
    }
    if (!plan) return;
    if (action === "pause") {
      void pausePlan(plan.id).catch((err) => console.error(err));
    } else if (action === "resume") {
      void resumePlan(plan.id).catch((err) => console.error(err));
    } else if (action === "edit") {
      openEditPlanSheet(plan.id);
    } else if (action === "delete") {
      openConfirmSheet({
        title: "Eliminar plan",
        message: `¿Eliminar el plan "${plan.name}" y todas sus lecturas? Esta acción no se puede deshacer.`,
        confirmLabel: "Eliminar plan",
        danger: true,
        onConfirm: async () => {
          await deletePlan(plan.id);
          goToList();
        },
      });
    } else if (action === "add-reading") {
      void openReadingSheet(plan.id, { date: defaultReadingDate(plan) });
    }
    return;
  }
  const toggle = target.closest<HTMLElement>("[data-reading-toggle]");
  if (toggle) {
    const id = toggle.getAttribute("data-reading-toggle") || "";
    void togglePlanItem(id).catch((err) => console.error(err));
    return;
  }
  const read = target.closest<HTMLElement>("[data-reading-read]");
  if (read) {
    const item = getPlanItem(read.getAttribute("data-reading-read") || "");
    if (item) readPassage(item);
    return;
  }
  const edit = target.closest<HTMLElement>("[data-reading-edit]");
  if (edit && plan) {
    void openReadingSheet(plan.id, { itemId: edit.getAttribute("data-reading-edit") || undefined });
    return;
  }
  const del = target.closest<HTMLElement>("[data-reading-delete]");
  if (del) {
    const item = getPlanItem(del.getAttribute("data-reading-delete") || "");
    if (!item) return;
    openConfirmSheet({
      title: "Eliminar lectura",
      message: `¿Eliminar "${item.label}" del plan?`,
      confirmLabel: "Eliminar",
      danger: true,
      onConfirm: async () => {
        await deletePlanItem(item.id);
      },
    });
    return;
  }
  if (target.closest("[data-cal-prev]")) {
    shiftCalendarMonth(-1);
    return;
  }
  if (target.closest("[data-cal-next]")) {
    shiftCalendarMonth(1);
    return;
  }
  if (target.closest("[data-cal-today]")) {
    calMonth = todayCalMonth();
    const title = byId("cal-title");
    if (title) title.textContent = formatMonthLabel(calMonth.year, calMonth.month);
    const body = byId("cal-body");
    if (body) body.innerHTML = skeletonHtml("list", 3);
    if (route.name === "detail") void hydrateCalendar(route.planId, renderToken);
    return;
  }
  const dayBtn = target.closest<HTMLElement>("[data-cal-day]");
  if (dayBtn && plan) {
    void openDaySheet(plan.id, dayBtn.getAttribute("data-cal-day") || "");
  }
}

export function initPlansView(): void {
  byId("plans-back-btn")?.addEventListener("click", goBack);
  byId("plans-new-btn")?.addEventListener("click", () => void openCreatePlanSheet());
  scrollHost()?.addEventListener("click", onScrollClick);
  bindPlansView({
    refresh: () => renderPlans(),
    openDetail: (planId, section) => openDetail(planId, section ?? "readings"),
  });
}
