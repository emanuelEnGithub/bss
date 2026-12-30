// Estadísticas (BSSB-17): cálculo puro, servicio con IndexedDB (fake) y persistencia.
import test from "node:test";
import assert from "node:assert/strict";

import {
  activityLevel,
  addDaysKey,
  aggregateDailyFromSessions,
  buildActivityCalendar,
  buildDailySeries,
  computeHomeSummary,
  computePeriodStats,
  computePlansProgress,
  formatDayLabel,
  formatDuration,
  formatMinutes,
  localDateKey,
  normalizeDailyStat,
  normalizePlan,
  normalizePlanItem,
  normalizeSession,
  normalizeSessions,
  parseLocalDateKey,
  periodLabel,
  splitSessionByDay,
  STATS_PERIODS,
} from "../src/core/readingStats.ts";

import {
  cancelScheduledStatsRefresh,
  getActivityCalendar,
  getDailySeries,
  getHomeSummary,
  getStatsOverview,
  invalidateStatsCache,
  onStatsChanged,
  scheduleStatsRefresh,
  STATS_REFRESH_DEBOUNCE_MS,
} from "../src/core/readingStatsService.ts";

const MIN = 60000;
const at = (y, m, d, h = 12, mi = 0) => new Date(y, m - 1, d, h, mi, 0, 0).getTime();
const NOW = new Date(2026, 11, 30, 12, 0, 0); // miércoles 30 de diciembre de 2026 (hora local)
const TODAY = "2026-12-30";

function makeSession(over = {}) {
  const startedAt = over.startedAt ?? at(2026, 12, 30, 9, 0);
  const readingMs = over.readingMs ?? 20 * MIN;
  const studyMs = over.studyMs ?? 0;
  const endedAt = over.endedAt !== undefined ? over.endedAt : startedAt + readingMs + studyMs;
  return {
    id: over.id ?? `s-${startedAt}`,
    startedAt,
    endedAt,
    updatedAt: startedAt + readingMs,
    heartbeatAt: startedAt + readingMs,
    open: over.open ?? endedAt === null,
    interrupted: false,
    readingMs,
    studyMs,
    wordsExposed: over.wordsExposed ?? 0,
    versesExposed: over.versesExposed ?? 0,
    chapters: over.chapters ?? ["01:1"],
    books: over.books ?? ["01"],
    wpmAvg: over.wpmAvg ?? null,
    wpmSamples: over.wpmSamples ?? 0,
  };
}

function makeDaily(over = {}) {
  return {
    date: TODAY,
    readingMs: 0,
    studyMs: 0,
    sessions: 0,
    wordsExposed: 0,
    versesExposed: 0,
    chapters: [],
    books: [],
    wpmSum: 0,
    wpmSamples: 0,
    updatedAt: 0,
    ...over,
  };
}

const PLANS = [
  { id: "p1", name: "Plan activo", description: "", startDate: "2026-12-01", durationDays: 30, status: "active", createdAt: "", updatedAt: "" },
  { id: "p2", name: "Plan pausado", description: "", startDate: "2026-12-01", durationDays: 10, status: "paused", createdAt: "", updatedAt: "" },
  { id: "p3", name: "Plan completado", description: "", startDate: "2026-11-01", durationDays: 10, status: "completed", createdAt: "", updatedAt: "" },
];

const PLAN_ITEMS = [
  { id: "i1", planId: "p1", date: "2026-12-29", order: 0, bookFile: "01", bookName: "Génesis", chapter: 1, startVerse: null, endVerse: null, label: "Génesis 1", status: "done", completedAt: 1, completedManually: true, updatedAt: "" },
  { id: "i2", planId: "p1", date: "2026-12-30", order: 1, bookFile: "01", bookName: "Génesis", chapter: 2, startVerse: null, endVerse: null, label: "Génesis 2", status: "done", completedAt: 2, completedManually: true, updatedAt: "" },
  { id: "i3", planId: "p1", date: "2026-12-31", order: 2, bookFile: "01", bookName: "Génesis", chapter: 3, startVerse: null, endVerse: null, label: "Génesis 3", status: "pending", completedAt: null, completedManually: false, updatedAt: "" },
  { id: "i4", planId: "p2", date: "2026-12-30", order: 0, bookFile: "19", bookName: "Salmos", chapter: 23, startVerse: null, endVerse: null, label: "Salmos 23", status: "pending", completedAt: null, completedManually: false, updatedAt: "" },
  { id: "i5", planId: "p3", date: "2026-11-02", order: 0, bookFile: "19", bookName: "Salmos", chapter: 1, startVerse: null, endVerse: null, label: "Salmos 1", status: "done", completedAt: 1, completedManually: true, updatedAt: "" },
  { id: "i6", planId: "p3", date: "2026-11-03", order: 1, bookFile: "19", bookName: "Salmos", chapter: 2, startVerse: null, endVerse: null, label: "Salmos 2", status: "done", completedAt: 2, completedManually: true, updatedAt: "" },
];

const DAILY_FIXTURE = [
  makeDaily({ date: "2026-12-30", readingMs: 30 * MIN, studyMs: 10 * MIN, sessions: 2, wordsExposed: 300, versesExposed: 12, chapters: ["01:1", "01:2"], books: ["01"], wpmSum: 2000, wpmSamples: 10 }),
  makeDaily({ date: "2026-12-29", readingMs: 20 * MIN, studyMs: 5 * MIN, sessions: 1, wordsExposed: 180, versesExposed: 8, chapters: ["01:2", "19:23"], books: ["01", "19"], wpmSum: 750, wpmSamples: 5 }),
  makeDaily({ date: "2026-12-28", readingMs: 15 * MIN, sessions: 1, chapters: ["19:23"], books: ["19"] }),
  makeDaily({ date: "2026-12-20", readingMs: 60 * MIN, sessions: 1, chapters: ["01:1"], books: ["01"] }),
  makeDaily({ date: "2026-11-10", readingMs: 40 * MIN, sessions: 1, chapters: ["01:1"], books: ["01"] }),
];

/* ---------- Fake IndexedDB mínimo para probar el servicio ---------- */

const fakeStores = new Map();
const fakeDb = {
  objectStoreNames: { contains: (name) => fakeStores.has(name) },
  transaction: () => ({
    objectStore: (name) => ({
      getAll: () => {
        const req = {};
        queueMicrotask(() => {
          req.result = [...(fakeStores.get(name)?.values() ?? [])];
          req.onsuccess?.();
        });
        return req;
      },
    }),
  }),
  onversionchange: null,
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = fakeDb;
      req.onsuccess?.();
    });
    return req;
  },
};

function seedStores(data) {
  fakeStores.clear();
  for (const [name, rows] of Object.entries(data)) {
    const map = new Map();
    for (const row of rows) map.set(row.id ?? row.date, row);
    fakeStores.set(name, map);
  }
}

/* ---------- Pruebas puras ---------- */

test("fechas locales, periodos y formato legible", () => {
  assert.equal(localDateKey(new Date(2026, 11, 30, 23, 59)), "2026-12-30");
  assert.equal(localDateKey(new Date(2026, 0, 1, 0, 1)), "2026-01-01");
  assert.ok(parseLocalDateKey("2026-12-30"));
  assert.equal(parseLocalDateKey("2026-02-31"), null);
  assert.equal(parseLocalDateKey("30-12-2026"), null);
  assert.equal(addDaysKey("2026-12-30", -6), "2026-12-24");
  assert.equal(addDaysKey("2026-12-31", 1), "2027-01-01");
  assert.deepEqual(
    STATS_PERIODS.map((p) => p.id),
    ["today", "7d", "30d", "month", "all"]
  );
  assert.equal(periodLabel("7d"), "7 días");
  assert.equal(periodLabel("all"), "Histórico");
  assert.equal(formatDuration(0), "0 min");
  assert.equal(formatDuration(45000), "45 s");
  assert.equal(formatDuration(20 * MIN), "20 min");
  assert.equal(formatDuration(90 * MIN), "1 h 30 min");
  assert.equal(formatDuration(120 * MIN), "2 h");
  assert.equal(formatMinutes(30000), "<1 min");
  assert.equal(formatMinutes(5 * MIN), "5 min");
  assert.equal(formatDayLabel("2026-12-30"), "miércoles 30 de diciembre de 2026");
});

test("sesión que cruza medianoche se reparte por día local sin perder ms", () => {
  const session = makeSession({
    id: "midnight",
    startedAt: at(2026, 12, 29, 23, 30),
    endedAt: at(2026, 12, 30, 0, 30),
    readingMs: 40 * MIN,
    studyMs: 20 * MIN,
    versesExposed: 10,
    wordsExposed: 100,
    chapters: ["01:1"],
    books: ["01"],
  });
  const slices = splitSessionByDay(session);
  assert.equal(slices.length, 2);
  assert.equal(slices[0].date, "2026-12-29");
  assert.equal(slices[1].date, "2026-12-30");
  assert.equal(slices[0].readingMs, 20 * MIN);
  assert.equal(slices[1].readingMs, 20 * MIN);
  assert.equal(slices[0].studyMs, 10 * MIN);
  assert.equal(slices[1].studyMs, 10 * MIN);
  assert.equal(slices[0].versesExposed + slices[1].versesExposed, 10);
  assert.equal(slices[0].wordsExposed + slices[1].wordsExposed, 100);

  const daily = aggregateDailyFromSessions([session]);
  assert.equal(daily["2026-12-29"].readingMs, 20 * MIN);
  assert.equal(daily["2026-12-29"].studyMs, 10 * MIN);
  assert.equal(daily["2026-12-29"].sessions, 1, "la sesión cuenta en el día en que empezó");
  assert.equal(daily["2026-12-30"].readingMs, 20 * MIN);
  assert.equal(daily["2026-12-30"].studyMs, 10 * MIN);
  assert.equal(daily["2026-12-30"].sessions, 0, "no se duplica la sesión en el día siguiente");
  assert.deepEqual(daily["2026-12-30"].chapters, ["01:1"]);
  assert.deepEqual(daily["2026-12-30"].books, ["01"]);
});

test("deduplicación por id, intervalos idénticos y solapamientos", () => {
  const s1 = makeSession({ id: "dup", startedAt: at(2026, 12, 30, 9, 0), readingMs: 10 * MIN, endedAt: at(2026, 12, 30, 9, 10) });
  const s1b = makeSession({ id: "dup", startedAt: at(2026, 12, 30, 9, 0), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 30) });
  const s2 = makeSession({ id: "other-id", startedAt: at(2026, 12, 30, 9, 0), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 30) });
  const deduped = normalizeSessions([s1, s1b, s2]);
  assert.equal(deduped.length, 1, "mismo id (último gana) e intervalo idéntico no se duplican");
  assert.equal(deduped[0].readingMs, 30 * MIN);

  const a = makeSession({ id: "a", startedAt: at(2026, 12, 30, 9, 0), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 30) });
  const b = makeSession({ id: "b", startedAt: at(2026, 12, 30, 9, 15), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 45) });
  const clamped = normalizeSessions([b, a]);
  assert.equal(clamped.length, 2);
  assert.equal(clamped[1].startedAt, at(2026, 12, 30, 9, 30), "el solapamiento se recorta al final del anterior");
  assert.equal(clamped[1].readingMs, 15 * MIN);
  const stats = computePeriodStats({ dailyStats: [], sessions: [a, b], period: "today", now: NOW });
  assert.equal(stats.readingMs, 45 * MIN);
  assert.equal(stats.sessions, 2);
});

test("computePeriodStats: periodos, lectura/estudio, racha, WPM ponderado y libros", () => {
  const base = { dailyStats: DAILY_FIXTURE, sessions: [], plans: PLANS, planItems: PLAN_ITEMS, now: NOW };

  const today = computePeriodStats({ ...base, period: "today" });
  assert.equal(today.from, TODAY);
  assert.equal(today.to, TODAY);
  assert.equal(today.readingMs, 30 * MIN);
  assert.equal(today.studyMs, 10 * MIN);
  assert.equal(today.sessions, 2);
  assert.equal(today.activeDays, 1);
  assert.equal(today.streakDays, 3, "racha: 28, 29 y 30 activos");
  assert.equal(today.versesExposed, 12);
  assert.equal(today.wordsExposed, 300);
  assert.equal(today.chaptersCount, 2);
  assert.equal(today.booksCount, 1);
  assert.equal(today.avgWpm, 200);
  assert.equal(today.hasData, true);
  assert.deepEqual(today.books, [{ bookFile: "01", bookName: "Génesis", chaptersCount: 2, chapters: ["01:1", "01:2"] }]);

  const week = computePeriodStats({ ...base, period: "7d" });
  assert.equal(week.from, "2026-12-24");
  assert.equal(week.to, TODAY);
  assert.equal(week.readingMs, 65 * MIN);
  assert.equal(week.studyMs, 15 * MIN);
  assert.equal(week.sessions, 4);
  assert.equal(week.activeDays, 3);
  assert.equal(week.streakDays, 3);
  assert.equal(week.versesExposed, 20);
  assert.equal(week.chaptersCount, 3);
  assert.equal(week.booksCount, 2);
  assert.equal(week.avgWpm, 183.3, "(2000 + 750) / 15 muestras");
  assert.equal(week.plansProgress.length, 3);

  const month = computePeriodStats({ ...base, period: "month" });
  assert.equal(month.from, "2026-12-01");
  assert.equal(month.readingMs, 125 * MIN);
  assert.equal(month.sessions, 5);
  assert.equal(month.activeDays, 4);

  const d30 = computePeriodStats({ ...base, period: "30d" });
  assert.equal(d30.from, "2026-12-01");
  assert.equal(d30.readingMs, 125 * MIN);

  const all = computePeriodStats({ ...base, period: "all" });
  assert.equal(all.from, "2026-11-10");
  assert.equal(all.readingMs, 165 * MIN);
  assert.equal(all.sessions, 6);
  assert.equal(all.activeDays, 5);
  assert.equal(all.streakDays, 3);
});

test("estado vacío honesto: ceros, avgWpm null y hasData false", () => {
  const empty = computePeriodStats({ dailyStats: [], sessions: [], plans: [], planItems: [], period: "7d", now: NOW });
  assert.equal(empty.hasData, false);
  assert.equal(empty.readingMs, 0);
  assert.equal(empty.studyMs, 0);
  assert.equal(empty.sessions, 0);
  assert.equal(empty.activeDays, 0);
  assert.equal(empty.streakDays, 0);
  assert.equal(empty.avgWpm, null);
  assert.deepEqual(empty.books, []);
  assert.deepEqual(empty.plansProgress, []);

  const series = buildDailySeries({ dailyStats: [], sessions: [], period: "7d", now: NOW });
  assert.equal(series.length, 7);
  assert.ok(series.every((p) => p.readingMs === 0 && p.studyMs === 0 && p.sessions === 0));

  const cal = buildActivityCalendar({ dailyStats: [], sessions: [], year: 2026, month: 12, now: NOW });
  assert.equal(cal.activeDays, 0);
  assert.ok(cal.weeks.flat().every((c) => c.level === 0));

  const home = computeHomeSummary({ dailyStats: [], sessions: [], plans: [], planItems: [], now: NOW });
  assert.equal(home.hasData, false);
  assert.equal(home.readingMs, 0);
  assert.equal(home.streakDays, 0);
  assert.equal(home.activePlansPercent, null);
  assert.equal(home.hasPlans, false);
});

test("si no hay agregados diarios se derivan de las sesiones; el agregado diario manda sin doble conteo", () => {
  const sessions = [
    makeSession({ id: "s1", startedAt: at(2026, 12, 30, 9, 0), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 30), wpmAvg: 180, wpmSamples: 4 }),
    makeSession({ id: "s2", startedAt: at(2026, 12, 29, 9, 0), readingMs: 15 * MIN, endedAt: at(2026, 12, 29, 9, 15), wpmAvg: 220, wpmSamples: 6 }),
  ];
  const derived = computePeriodStats({ dailyStats: [], sessions, period: "7d", now: NOW });
  assert.equal(derived.readingMs, 45 * MIN);
  assert.equal(derived.sessions, 2);
  assert.equal(derived.activeDays, 2);
  assert.equal(derived.avgWpm, 204, "(180*4 + 220*6) / 10");

  const series = buildDailySeries({ dailyStats: [], sessions, period: "7d", now: NOW });
  assert.equal(series.find((p) => p.date === "2026-12-30").readingMs, 30 * MIN);
  assert.equal(series.find((p) => p.date === "2026-12-29").readingMs, 15 * MIN);
  assert.equal(series.find((p) => p.date === "2026-12-28").readingMs, 0);

  const withDaily = computePeriodStats({
    dailyStats: [makeDaily({ date: "2026-12-30", readingMs: 10 * MIN, sessions: 1, chapters: ["01:1"], books: ["01"] })],
    sessions,
    period: "today",
    now: NOW,
  });
  assert.equal(withDaily.readingMs, 10 * MIN, "el agregado diario persistido prevalece sobre la sesión");
  assert.equal(withDaily.sessions, 1);
});

test("buildDailySeries: longitudes por periodo y días con ceros", () => {
  const base = { dailyStats: DAILY_FIXTURE, sessions: [], now: NOW };
  assert.equal(buildDailySeries({ ...base, period: "today" }).length, 1);
  const week = buildDailySeries({ ...base, period: "7d" });
  assert.equal(week.length, 7);
  assert.equal(week[0].date, "2026-12-24");
  assert.equal(week[6].date, "2026-12-30");
  assert.equal(week[6].readingMs, 30 * MIN);
  assert.equal(week[0].readingMs, 0);
  const month = buildDailySeries({ ...base, period: "month" });
  assert.equal(month.length, 30);
  assert.equal(month[0].date, "2026-12-01");
  const d30 = buildDailySeries({ ...base, period: "30d" });
  assert.equal(d30.length, 30);
  const all = buildDailySeries({ ...base, period: "all" });
  assert.equal(all[0].date, "2026-11-10");
  assert.equal(all[all.length - 1].date, TODAY);
});

test("calendario mensual: matriz lunes-domingo, niveles y navegación de mes", () => {
  const cal = buildActivityCalendar({ dailyStats: DAILY_FIXTURE, sessions: [], year: 2026, month: 12, now: NOW });
  assert.equal(cal.year, 2026);
  assert.equal(cal.month, 12);
  assert.equal(cal.label, "Diciembre 2026");
  assert.ok(cal.weeks.every((w) => w.length === 7));
  assert.equal(new Date(parseLocalDateKey(cal.weeks[0][0].date)).getDay(), 1, "la primera columna es lunes");
  const cells = cal.weeks.flat();
  const dec30 = cells.find((c) => c.date === TODAY);
  assert.equal(dec30.inMonth, true);
  assert.equal(dec30.isToday, true);
  assert.equal(dec30.level, 3, "40 min totales → nivel 3");
  assert.equal(cells.find((c) => c.date === "2026-12-29").level, 2, "25 min → nivel 2");
  assert.equal(cells.find((c) => c.date === "2026-12-28").level, 2, "15 min → nivel 2");
  assert.equal(cells.find((c) => c.date === "2026-12-20").level, 4, "60 min → nivel 4");
  assert.equal(cells.find((c) => c.date === "2026-12-25").level, 0);
  assert.equal(cal.activeDays, 4);
  assert.equal(activityLevel(0, 0), 0);
  assert.equal(activityLevel(14 * MIN, 0), 1);
  assert.equal(activityLevel(0, 30 * MIN), 3);

  const jan = buildActivityCalendar({ dailyStats: DAILY_FIXTURE, sessions: [], year: 2026, month: 13, now: NOW });
  assert.equal(jan.year, 2027);
  assert.equal(jan.month, 1);
  assert.equal(jan.label, "Enero 2027");
});

test("progreso de planes: activos, pausados y completados aparte", () => {
  const progress = computePlansProgress(PLANS, PLAN_ITEMS);
  assert.equal(progress.length, 3);
  assert.deepEqual(progress[0], { planId: "p1", name: "Plan activo", done: 2, total: 3, percent: 67, status: "active" });
  assert.deepEqual(progress[1], { planId: "p2", name: "Plan pausado", done: 0, total: 1, percent: 0, status: "paused" });
  assert.deepEqual(progress[2], { planId: "p3", name: "Plan completado", done: 2, total: 2, percent: 100, status: "completed" });

  const stats = computePeriodStats({ dailyStats: DAILY_FIXTURE, sessions: [], plans: PLANS, planItems: PLAN_ITEMS, period: "today", now: NOW });
  const active = stats.plansProgress.filter((p) => p.status === "active" || p.status === "paused");
  assert.equal(active.length, 2);
  assert.equal(active.reduce((s, p) => s + p.done, 0), 2);
  assert.equal(active.reduce((s, p) => s + p.total, 0), 4);

  const emptyItems = computePlansProgress([{ ...PLANS[0], id: "p9" }], []);
  assert.deepEqual(emptyItems[0], { planId: "p9", name: "Plan activo", done: 0, total: 0, percent: 0, status: "active" });
});

test("computeHomeSummary: hoy, racha, días activos y planes activos", () => {
  const summary = computeHomeSummary({ dailyStats: DAILY_FIXTURE, sessions: [], plans: PLANS, planItems: PLAN_ITEMS, now: NOW });
  assert.equal(summary.date, TODAY);
  assert.equal(summary.hasData, true);
  assert.equal(summary.readingMs, 30 * MIN);
  assert.equal(summary.studyMs, 10 * MIN);
  assert.equal(summary.versesExposed, 12);
  assert.equal(summary.streakDays, 3);
  assert.equal(summary.activeDays7, 3);
  assert.equal(summary.plansProgress.length, 2, "solo activos y pausados");
  assert.equal(summary.activePlansDone, 2);
  assert.equal(summary.activePlansTotal, 4);
  assert.equal(summary.activePlansPercent, 50);
  assert.equal(summary.hasPlans, true);

  const sessionsOnly = computeHomeSummary({
    dailyStats: [],
    sessions: [makeSession({ id: "today-only", startedAt: at(2026, 12, 30, 8, 0), readingMs: 25 * MIN, endedAt: at(2026, 12, 30, 8, 25), versesExposed: 5 })],
    plans: [],
    planItems: [],
    now: NOW,
  });
  assert.equal(sessionsOnly.hasData, true);
  assert.equal(sessionsOnly.readingMs, 25 * MIN);
  assert.equal(sessionsOnly.versesExposed, 5);
  assert.equal(sessionsOnly.streakDays, 1);
});

test("normalizadores toleran ISO/número y valores inválidos", () => {
  const s = normalizeSession({ id: "iso", startedAt: "2026-12-30T09:00:00.000Z", endedAt: "2026-12-30T09:10:00.000Z", readingMs: 600000, chapters: ["01:1"], books: ["01"], wpmAvg: 150, wpmSamples: 2 });
  assert.ok(s);
  assert.equal(typeof s.startedAt, "number");
  assert.equal(s.readingMs, 600000);
  assert.equal(s.wpmAvg, 150);
  assert.equal(normalizeSession({ id: "bad" }), null);
  assert.equal(normalizeDailyStat({ date: "2026-02-31" }), null);
  assert.equal(normalizeDailyStat({ date: "2026-12-30", chapters: ["01:1"] }).books[0], "01");
  const plan = normalizePlan({ id: "p", name: "Léeme", status: "raro" });
  assert.equal(plan.status, "active");
  const item = normalizePlanItem({ id: "i", planId: "p", date: "2026-12-30", completed: true, bookFile: "01", chapter: 1 });
  assert.equal(item.status, "done");
  assert.equal(item.bookName, "Génesis");
});

/* ---------- Servicio + persistencia (IndexedDB fake) ---------- */

test("servicio: lee los cuatro almacenes, cachea, tolera almacenes ausentes y persiste tras reiniciar", async () => {
  seedStores({
    reading_daily_stats: DAILY_FIXTURE,
    reading_sessions: [makeSession({ id: "srv-1", startedAt: at(2026, 12, 30, 9, 0), readingMs: 30 * MIN, endedAt: at(2026, 12, 30, 9, 30), chapters: ["01:1", "01:2"], books: ["01"], versesExposed: 12 })],
    reading_plans: PLANS,
    reading_plan_items: PLAN_ITEMS,
  });
  invalidateStatsCache();

  const today = await getStatsOverview("today", NOW);
  assert.equal(today.readingMs, 30 * MIN);
  assert.equal(today.studyMs, 10 * MIN);
  assert.equal(today.avgWpm, 200);
  assert.equal(today.plansProgress.length, 3);

  const week = await getStatsOverview("7d", NOW);
  assert.equal(week.readingMs, 65 * MIN);

  const series = await getDailySeries("7d", NOW);
  assert.equal(series.length, 7);
  assert.equal(series[6].readingMs, 30 * MIN);

  const cal = await getActivityCalendar(2026, 12, NOW);
  assert.equal(cal.activeDays, 4);

  const home = await getHomeSummary(NOW);
  assert.equal(home.readingMs, 30 * MIN);
  assert.equal(home.streakDays, 3);
  assert.equal(home.activePlansPercent, 50);

  // "Reinicio": se invalida la caché y se vuelve a leer del almacén persistente.
  invalidateStatsCache();
  const again = await getHomeSummary(NOW);
  assert.deepEqual(again, home, "los mismos datos tras reiniciar la caché");

  // Almacenes inexistentes (worktree sin idb v4): todo vacío y honesto.
  seedStores({});
  invalidateStatsCache();
  const missing = await getStatsOverview("7d", NOW);
  assert.equal(missing.hasData, false);
  assert.equal(missing.readingMs, 0);
  assert.equal(missing.avgWpm, null);
  const missingHome = await getHomeSummary(NOW);
  assert.equal(missingHome.hasData, false);
  assert.equal(missingHome.readingMs, 0);
  const missingCal = await getActivityCalendar(2026, 12, NOW);
  assert.equal(missingCal.activeDays, 0);

  // Vuelve a sembrar datos para comprobar que el servicio no se queda con la caché vacía.
  seedStores({ reading_daily_stats: [makeDaily({ date: TODAY, readingMs: 5 * MIN, sessions: 1 })] });
  invalidateStatsCache();
  const reloaded = await getStatsOverview("today", NOW);
  assert.equal(reloaded.readingMs, 5 * MIN);
});

test("servicio: refresco con debounce y cancelación", async () => {
  let calls = 0;
  const off = onStatsChanged(() => {
    calls += 1;
  });
  try {
    scheduleStatsRefresh();
    scheduleStatsRefresh();
    scheduleStatsRefresh();
    await new Promise((r) => setTimeout(r, STATS_REFRESH_DEBOUNCE_MS + 120));
    assert.equal(calls, 1, "varios eventos en ráfaga producen un solo refresco");

    scheduleStatsRefresh();
    cancelScheduledStatsRefresh();
    await new Promise((r) => setTimeout(r, STATS_REFRESH_DEBOUNCE_MS + 120));
    assert.equal(calls, 1, "cancelar evita el refresco pendiente");
  } finally {
    off();
    cancelScheduledStatsRefresh();
  }
});
