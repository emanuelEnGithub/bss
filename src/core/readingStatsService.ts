/**
 * Servicio de estadísticas: lee los almacenes del contrato con `storeGetAll`
 * (tolerando que aún no existan: devuelve []), cachea en memoria y expone los
 * cálculos puros de `readingStats.ts`. El refresco tras eventos del bus es con
 * debounce; no usa intervalos ni procesos en segundo plano.
 */
import { storeGetAll } from "./cache/idb.ts";
import {
  buildActivityCalendar,
  buildDailySeries,
  computeHomeSummary,
  computePeriodStats,
  normalizeDailyStat,
  normalizePlan,
  normalizePlanItem,
  normalizeSessions,
  type ActivityCalendar,
  type DailyPoint,
  type HomeSummary,
  type PeriodStats,
  type ReadingDailyStat,
  type ReadingPlan,
  type ReadingPlanItem,
  type ReadingSession,
  type StatsPeriod,
} from "./readingStats.ts";

export interface StatsData {
  dailyStats: ReadingDailyStat[];
  sessions: ReadingSession[];
  plans: ReadingPlan[];
  planItems: ReadingPlanItem[];
}

let cache: StatsData | null = null;
let inflight: Promise<StatsData> | null = null;
let lastError: string | null = null;

async function readStore<T>(store: string): Promise<T[]> {
  try {
    const rows = await storeGetAll<T>(store);
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    return [];
  }
}

async function loadData(): Promise<StatsData> {
  if (cache) return cache;
  if (!inflight) {
    lastError = null;
    inflight = (async () => {
      const [dailyRaw, sessionsRaw, plansRaw, itemsRaw] = await Promise.all([
        readStore<unknown>("reading_daily_stats"),
        readStore<unknown>("reading_sessions"),
        readStore<unknown>("reading_plans"),
        readStore<unknown>("reading_plan_items"),
      ]);
      const data: StatsData = {
        dailyStats: dailyRaw.map(normalizeDailyStat).filter((d): d is ReadingDailyStat => d !== null),
        sessions: normalizeSessions(sessionsRaw),
        plans: plansRaw.map(normalizePlan).filter((p): p is ReadingPlan => p !== null),
        planItems: itemsRaw.map(normalizePlanItem).filter((p): p is ReadingPlanItem => p !== null),
      };
      cache = data;
      return data;
    })().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function invalidateStatsCache(): void {
  cache = null;
  inflight = null;
}

export function getStatsLoadError(): string | null {
  return lastError;
}

export async function getStatsOverview(period: StatsPeriod = "today", now: Date | number = new Date()): Promise<PeriodStats> {
  const data = await loadData();
  return computePeriodStats({
    dailyStats: data.dailyStats,
    sessions: data.sessions,
    plans: data.plans,
    planItems: data.planItems,
    period,
    now,
  });
}

export async function getDailySeries(period: StatsPeriod = "7d", now: Date | number = new Date()): Promise<DailyPoint[]> {
  const data = await loadData();
  return buildDailySeries({
    dailyStats: data.dailyStats,
    sessions: data.sessions,
    period,
    now,
  });
}

export async function getActivityCalendar(year: number, month: number, now: Date | number = new Date()): Promise<ActivityCalendar> {
  const data = await loadData();
  return buildActivityCalendar({
    dailyStats: data.dailyStats,
    sessions: data.sessions,
    year,
    month,
    now,
  });
}

/** Resumen compacto de Home: solo agregado de hoy + racha/días recientes + planes. */
export async function getHomeSummary(now: Date | number = new Date()): Promise<HomeSummary> {
  const data = await loadData();
  return computeHomeSummary({
    dailyStats: data.dailyStats,
    sessions: data.sessions,
    plans: data.plans,
    planItems: data.planItems,
    now,
  });
}

/* ---------- Refresco con debounce ---------- */

export const STATS_REFRESH_DEBOUNCE_MS = 250;

const refreshListeners = new Set<() => void>();
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

export function onStatsChanged(listener: () => void): () => void {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
}

/** Invalida la caché tras una ráfaga de eventos y avisa a las vistas suscritas. */
export function scheduleStatsRefresh(): void {
  if (typeof setTimeout === "undefined") return;
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    invalidateStatsCache();
    for (const listener of [...refreshListeners]) {
      try {
        listener();
      } catch (err) {
        console.error(err);
      }
    }
  }, STATS_REFRESH_DEBOUNCE_MS);
}

export function cancelScheduledStatsRefresh(): void {
  if (refreshTimer !== null) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}
