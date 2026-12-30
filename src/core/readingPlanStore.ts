/**
 * Persistencia y caché de planes de lectura.
 *
 * Almacenes IndexedDB (bbs-cache): `reading_plans` (keyPath id) y
 * `reading_plan_items` (keyPath id, índices byPlan/byDate). Usa el respaldo en
 * memoria + localStorage de `cache/idb.ts` cuando IndexedDB no está disponible.
 * La caché síncrona permite pintar Home y la vista de Planes sin esperas; las
 * escrituras se encadenan para conservar el orden.
 *
 * La actividad lectora real se lee de `reading_daily_stats` (contrato
 * compartido) tolerando que el almacén no exista todavía.
 */
import {
  STORE_READING_PLAN_ITEMS,
  STORE_READING_PLANS,
  storeDelete,
  storeGetAll,
  storePut,
} from "./cache/idb.ts";
import {
  addDays,
  buildPlanItem,
  buildPlanSchedule,
  completePlanIfDone as derivePlanStatus,
  diffDays,
  getMonthView,
  getPlanProgress,
  isValidDayKey,
  listOverdueItems as pureListOverdue,
  listTodayItems as pureListToday,
  normalizePlan,
  normalizePlanItem,
  pausePlan as purePausePlan,
  resumePlan as pureResumePlan,
  sortPlanItems,
  sortPlans,
  summarizeHomePlans,
  todayKey,
  type ActivityDay,
  type BookLike,
  type HomePlanSummary,
  type MonthView,
  type PlanPassageInput,
  type PlanProgress,
  type PlanScheduleInput,
  type ReadingPlan,
  type ReadingPlanItem,
} from "./readingPlans.ts";

/** Almacén de agregados diarios del detector (puede no existir en esta rama). */
const STORE_DAILY_STATS = "reading_daily_stats";

const planCache = new Map<string, ReadingPlan>();
const itemCache = new Map<string, ReadingPlanItem>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();
const changeListeners = new Set<() => void>();

/** Suscripción a mutaciones de planes (la feature la reenvía al bus como `plans:changed`). */
export function onPlansChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function notifyPlansChanged(): void {
  for (const listener of [...changeListeners]) {
    try {
      listener();
    } catch (err) {
      console.error(err);
    }
  }
}

function enqueueWrite(task: () => Promise<unknown>): Promise<void> {
  writeChain = writeChain
    .then(task, task)
    .then(
      () => undefined,
      () => undefined
    );
  return writeChain;
}

/* ---------- Carga ---------- */

export function ensureReadingPlansLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const [plansRaw, itemsRaw] = await Promise.all([
        storeGetAll<ReadingPlan>(STORE_READING_PLANS),
        storeGetAll<ReadingPlanItem>(STORE_READING_PLAN_ITEMS),
      ]);
      for (const raw of plansRaw) {
        const plan = normalizePlan(raw);
        if (plan) planCache.set(plan.id, plan);
      }
      for (const raw of itemsRaw) {
        const item = normalizePlanItem(raw);
        if (item) itemCache.set(item.id, item);
      }
    } catch {
      // Sin IndexedDB ni localStorage: los planes siguen en memoria.
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isReadingPlansLoaded(): boolean {
  return loaded;
}

/** Recarga desde el almacén (pruebas / recuperación). */
export async function reloadReadingPlans(): Promise<void> {
  if (loadPromise) {
    try {
      await loadPromise;
    } catch {
      /* ignora */
    }
  }
  loaded = false;
  loadPromise = null;
  planCache.clear();
  itemCache.clear();
  await ensureReadingPlansLoaded();
}

/* ---------- Lecturas síncronas ---------- */

export function listPlans(): ReadingPlan[] {
  return sortPlans([...planCache.values()]);
}

export function getPlan(planId: string): ReadingPlan | undefined {
  return planCache.get(planId);
}

export function getPlanItem(itemId: string): ReadingPlanItem | undefined {
  return itemCache.get(itemId);
}

export function listPlanItems(planId?: string): ReadingPlanItem[] {
  const all = [...itemCache.values()];
  return sortPlanItems(planId ? all.filter((i) => i.planId === planId) : all);
}

export function listActivePlans(): ReadingPlan[] {
  return listPlans().filter((p) => p.status === "active");
}

export function listPausedPlans(): ReadingPlan[] {
  return listPlans().filter((p) => p.status === "paused");
}

export function listCompletedPlans(): ReadingPlan[] {
  return listPlans().filter((p) => p.status === "completed");
}

function planItems(planId: string): ReadingPlanItem[] {
  return listPlanItems(planId);
}

function maxOrderOnDate(planId: string, date: string): number {
  let max = -1;
  for (const item of itemCache.values()) {
    if (item.planId === planId && item.date === date && item.order > max) max = item.order;
  }
  return max;
}

/* ---------- Mutaciones ---------- */

export interface CreatedPlan {
  plan: ReadingPlan;
  items: ReadingPlanItem[];
}

/** Crea un plan (plantilla o pasajes manuales) con sus lecturas programadas. */
export async function createPlan(
  input: PlanScheduleInput,
  books: BookLike[] = [],
  now: Date = new Date()
): Promise<CreatedPlan> {
  await ensureReadingPlansLoaded();
  const built = buildPlanSchedule(input, books, now);
  planCache.set(built.plan.id, built.plan);
  for (const item of built.items) itemCache.set(item.id, item);
  await enqueueWrite(async () => {
    await storePut(STORE_READING_PLANS, built.plan);
    if (built.items.length > 0) await storePut(STORE_READING_PLAN_ITEMS, built.items);
  });
  notifyPlansChanged();
  return built;
}

export interface PlanPatch {
  name?: string;
  description?: string;
  startDate?: string;
  durationDays?: number;
}

/** Modifica nombre, descripción, fecha de inicio (desplaza las lecturas) o duración. */
export async function updatePlan(
  planId: string,
  patch: PlanPatch,
  now: Date = new Date()
): Promise<ReadingPlan | null> {
  await ensureReadingPlansLoaded();
  const existing = planCache.get(planId);
  if (!existing) return null;
  const name = patch.name !== undefined ? String(patch.name).trim() : existing.name;
  if (!name) throw new Error("El nombre del plan es obligatorio.");
  if (name.length > 80) throw new Error("El nombre no puede superar 80 caracteres.");
  const description =
    patch.description !== undefined ? String(patch.description).trim() : existing.description;
  if (description.length > 400) throw new Error("La descripción no puede superar 400 caracteres.");
  const startDate = patch.startDate !== undefined ? patch.startDate : existing.startDate;
  if (!isValidDayKey(startDate)) throw new Error("La fecha de inicio no es válida.");
  const durationDays =
    patch.durationDays !== undefined ? Math.trunc(Number(patch.durationDays)) : existing.durationDays;
  if (!Number.isFinite(durationDays) || durationDays < 1 || durationDays > 1000) {
    throw new Error("La duración debe estar entre 1 y 1000 días.");
  }
  const iso = now.toISOString();
  const next: ReadingPlan = { ...existing, name, description, startDate, durationDays, updatedAt: iso };

  const changedItems: ReadingPlanItem[] = [];
  if (startDate !== existing.startDate) {
    const delta = diffDays(existing.startDate, startDate);
    if (delta !== 0) {
      for (const item of itemCache.values()) {
        if (item.planId !== planId) continue;
        const shifted: ReadingPlanItem = { ...item, date: addDays(item.date, delta), updatedAt: iso };
        itemCache.set(shifted.id, shifted);
        changedItems.push(shifted);
      }
    }
  }
  const derived = derivePlanStatus(next, [...itemCache.values()], now);
  planCache.set(planId, derived);
  await enqueueWrite(async () => {
    await storePut(STORE_READING_PLANS, derived);
    if (changedItems.length > 0) await storePut(STORE_READING_PLAN_ITEMS, changedItems);
  });
  notifyPlansChanged();
  return derived;
}

/** Elimina el plan y todas sus lecturas en cascada. */
export async function deletePlan(planId: string): Promise<boolean> {
  await ensureReadingPlansLoaded();
  const existing = planCache.get(planId);
  if (!existing) return false;
  const itemIds = [...itemCache.values()].filter((i) => i.planId === planId).map((i) => i.id);
  planCache.delete(planId);
  for (const id of itemIds) itemCache.delete(id);
  await enqueueWrite(async () => {
    await storeDelete(STORE_READING_PLANS, planId);
    if (itemIds.length > 0) await storeDelete(STORE_READING_PLAN_ITEMS, itemIds);
  });
  notifyPlansChanged();
  return true;
}

export async function pausePlan(planId: string, now: Date = new Date()): Promise<ReadingPlan | null> {
  await ensureReadingPlansLoaded();
  const existing = planCache.get(planId);
  if (!existing) return null;
  const next = purePausePlan(existing, now);
  if (next === existing) return existing;
  planCache.set(planId, next);
  await enqueueWrite(() => storePut(STORE_READING_PLANS, next));
  notifyPlansChanged();
  return next;
}

export async function resumePlan(planId: string, now: Date = new Date()): Promise<ReadingPlan | null> {
  await ensureReadingPlansLoaded();
  const existing = planCache.get(planId);
  if (!existing) return null;
  const resumed = pureResumePlan(existing, now);
  const next = derivePlanStatus(resumed, [...itemCache.values()], now);
  if (next === existing) return existing;
  planCache.set(planId, next);
  await enqueueWrite(() => storePut(STORE_READING_PLANS, next));
  notifyPlansChanged();
  return next;
}

/** Deriva completed/active según si todas las lecturas están hechas. */
export async function completePlanIfDone(planId: string, now: Date = new Date()): Promise<ReadingPlan | null> {
  await ensureReadingPlansLoaded();
  const existing = planCache.get(planId);
  if (!existing) return null;
  const next = derivePlanStatus(existing, [...itemCache.values()], now);
  if (next === existing) return existing;
  planCache.set(planId, next);
  await enqueueWrite(() => storePut(STORE_READING_PLANS, next));
  notifyPlansChanged();
  return next;
}

/** Marca o desmarca manualmente una lectura (único camino para completarla). */
export async function togglePlanItem(
  itemId: string,
  done?: boolean,
  now: Date = new Date()
): Promise<ReadingPlanItem | null> {
  await ensureReadingPlansLoaded();
  const existing = itemCache.get(itemId);
  if (!existing) return null;
  const nextDone = typeof done === "boolean" ? done : existing.status !== "done";
  const iso = now.toISOString();
  const next: ReadingPlanItem = {
    ...existing,
    status: nextDone ? "done" : "pending",
    completedAt: nextDone ? now.getTime() : null,
    completedManually: nextDone,
    updatedAt: iso,
  };
  itemCache.set(itemId, next);
  const plan = planCache.get(next.planId);
  let nextPlan: ReadingPlan | null = plan ?? null;
  if (plan) {
    const derived = derivePlanStatus(plan, [...itemCache.values()], now);
    if (derived !== plan) {
      planCache.set(plan.id, derived);
      nextPlan = derived;
    }
  }
  await enqueueWrite(async () => {
    await storePut(STORE_READING_PLAN_ITEMS, next);
    if (plan && nextPlan && nextPlan !== plan) await storePut(STORE_READING_PLANS, nextPlan);
  });
  notifyPlansChanged();
  return next;
}

/** Añade una lectura programada a un plan (varios pasajes por día con `order`). */
export async function addPlanItem(
  planId: string,
  input: PlanPassageInput & { date: string },
  books: BookLike[] = [],
  now: Date = new Date()
): Promise<ReadingPlanItem> {
  await ensureReadingPlansLoaded();
  const plan = planCache.get(planId);
  if (!plan) throw new Error("El plan no existe.");
  const order = maxOrderOnDate(planId, input.date) + 1;
  const item = buildPlanItem(planId, input, books, order, now);
  itemCache.set(item.id, item);
  const derived = derivePlanStatus(plan, [...itemCache.values()], now);
  if (derived !== plan) planCache.set(planId, derived);
  await enqueueWrite(async () => {
    await storePut(STORE_READING_PLAN_ITEMS, item);
    if (derived !== plan) await storePut(STORE_READING_PLANS, derived);
  });
  notifyPlansChanged();
  return item;
}

export interface PlanItemPatch {
  date?: string;
  order?: number;
  bookFile?: string;
  bookName?: string;
  chapter?: number;
  startVerse?: number | null;
  endVerse?: number | null;
}

/** Edita una lectura programada (fecha, pasaje o rango de versículos). */
export async function updatePlanItem(
  itemId: string,
  patch: PlanItemPatch,
  books: BookLike[] = [],
  now: Date = new Date()
): Promise<ReadingPlanItem | null> {
  await ensureReadingPlansLoaded();
  const existing = itemCache.get(itemId);
  if (!existing) return null;
  const merged: PlanPassageInput & { date: string } = {
    date: patch.date !== undefined ? patch.date : existing.date,
    bookFile: patch.bookFile !== undefined ? patch.bookFile : existing.bookFile,
    bookName: patch.bookName !== undefined ? patch.bookName : existing.bookName,
    chapter: patch.chapter !== undefined ? patch.chapter : existing.chapter,
    startVerse: patch.startVerse !== undefined ? patch.startVerse : existing.startVerse,
    endVerse: patch.endVerse !== undefined ? patch.endVerse : existing.endVerse,
  };
  if (!isValidDayKey(merged.date)) throw new Error("La fecha de la lectura no es válida.");
  const order =
    patch.order !== undefined
      ? Math.max(0, Math.trunc(patch.order))
      : patch.date !== undefined && patch.date !== existing.date
        ? maxOrderOnDate(existing.planId, merged.date) + 1
        : existing.order;
  const rebuilt = buildPlanItem(existing.planId, merged, books, order, now);
  const next: ReadingPlanItem = {
    ...rebuilt,
    id: existing.id,
    status: existing.status,
    completedAt: existing.completedAt,
    completedManually: existing.completedManually,
  };
  itemCache.set(itemId, next);
  const plan = planCache.get(existing.planId);
  let nextPlan: ReadingPlan | null = plan ?? null;
  if (plan) {
    const derived = derivePlanStatus(plan, [...itemCache.values()], now);
    if (derived !== plan) {
      planCache.set(plan.id, derived);
      nextPlan = derived;
    }
  }
  await enqueueWrite(async () => {
    await storePut(STORE_READING_PLAN_ITEMS, next);
    if (plan && nextPlan && nextPlan !== plan) await storePut(STORE_READING_PLANS, nextPlan);
  });
  notifyPlansChanged();
  return next;
}

/** Elimina una lectura programada. */
export async function deletePlanItem(itemId: string, now: Date = new Date()): Promise<boolean> {
  await ensureReadingPlansLoaded();
  const existing = itemCache.get(itemId);
  if (!existing) return false;
  itemCache.delete(itemId);
  const plan = planCache.get(existing.planId);
  let nextPlan: ReadingPlan | null = plan ?? null;
  if (plan) {
    const derived = derivePlanStatus(plan, [...itemCache.values()], now);
    if (derived !== plan) {
      planCache.set(plan.id, derived);
      nextPlan = derived;
    }
  }
  await enqueueWrite(async () => {
    await storeDelete(STORE_READING_PLAN_ITEMS, itemId);
    if (plan && nextPlan && nextPlan !== plan) await storePut(STORE_READING_PLANS, nextPlan);
  });
  notifyPlansChanged();
  return true;
}

/* ---------- Consultas de hoy / atrasadas / progreso ---------- */

export function listTodayItems(planId?: string, today: string = todayKey()): ReadingPlanItem[] {
  if (planId) return pureListToday(planItems(planId), today);
  const activeIds = new Set(listActivePlans().map((p) => p.id));
  const items = [...itemCache.values()].filter((i) => activeIds.has(i.planId));
  return pureListToday(items, today);
}

export function listOverdueItems(planId?: string, today: string = todayKey()): ReadingPlanItem[] {
  if (planId) {
    const plan = planCache.get(planId);
    if (!plan || plan.status !== "active") return [];
    return pureListOverdue(planItems(planId), today);
  }
  const activeIds = new Set(listActivePlans().map((p) => p.id));
  const items = [...itemCache.values()].filter((i) => activeIds.has(i.planId));
  return pureListOverdue(items, today);
}

export function getPlanProgressFor(planId: string, today: string = todayKey()): PlanProgress | null {
  const plan = planCache.get(planId);
  if (!plan) return null;
  return getPlanProgress(plan, planItems(planId), today);
}

/* ---------- Actividad lectora real (detector) y calendario ---------- */

async function loadActivityByDate(): Promise<Record<string, ActivityDay>> {
  const out: Record<string, ActivityDay> = {};
  try {
    const rows = await storeGetAll<Record<string, unknown>>(STORE_DAILY_STATS);
    if (!Array.isArray(rows)) return out;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const date = typeof row.date === "string" ? row.date : "";
      if (!isValidDayKey(date)) continue;
      out[date] = {
        readingMs: Number(row.readingMs) || 0,
        studyMs: Number(row.studyMs) || 0,
        sessions: Number(row.sessions) || 0,
      };
    }
  } catch {
    /* almacén ausente o no disponible: sin actividad registrada */
  }
  return out;
}

export async function getActivityByDate(): Promise<Record<string, ActivityDay>> {
  return loadActivityByDate();
}

/** Vista mensual del calendario para un plan (o para todos si se omite `planId`). */
export async function getMonthViewFor(
  year: number,
  month: number,
  planId?: string,
  today: string = todayKey(),
  firstDayOfWeek: 0 | 1 = 1
): Promise<MonthView> {
  await ensureReadingPlansLoaded();
  const plans = planId ? (planCache.has(planId) ? [planCache.get(planId) as ReadingPlan] : []) : listPlans();
  const ids = new Set(plans.map((p) => p.id));
  const items = [...itemCache.values()].filter((i) => ids.has(i.planId));
  const activityByDate = await loadActivityByDate();
  return getMonthView(plans, items, year, month, activityByDate, today, firstDayOfWeek);
}

/* ---------- Resumen para Home ---------- */

export function getHomePlanSummary(today: string = todayKey()): HomePlanSummary {
  return summarizeHomePlans(listPlans(), [...itemCache.values()], today);
}
