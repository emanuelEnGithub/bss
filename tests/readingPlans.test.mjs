// Pruebas unitarias de planes de lectura: modelo puro, store, plantillas y calendario.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
  key(index) {
    return [...this.map.keys()][index] ?? null;
  }
  get length() {
    return this.map.size;
  }
}

const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });

const {
  PLAN_TEMPLATES,
  addDays,
  buildPlanSchedule,
  completePlanIfDone,
  dayKey,
  diffDays,
  formatDayLong,
  formatDayShort,
  formatDayWithWeekday,
  formatMonthLabel,
  getMonthView,
  getPlanProgress,
  getPlanTemplate,
  isValidDayKey,
  listOverdueItems,
  listTodayItems,
  monthMatrix,
  nextReading,
  normalizePlan,
  normalizePlanItem,
  passageLabel,
  pausePlan,
  resumePlan,
  sortPlans,
  summarizeHomePlans,
  todayKey,
  validatePlanInput,
} = await import("../src/core/readingPlans.ts");
const {
  addPlanItem,
  createPlan,
  deletePlan,
  deletePlanItem,
  ensureReadingPlansLoaded,
  getHomePlanSummary,
  getMonthViewFor,
  getPlan,
  getPlanItem,
  getPlanProgressFor,
  isReadingPlansLoaded,
  listActivePlans,
  listCompletedPlans,
  listOverdueItems: storeListOverdue,
  listPlanItems,
  listPlans,
  listTodayItems: storeListToday,
  onPlansChanged,
  pausePlan: storePausePlan,
  reloadReadingPlans,
  resumePlan: storeResumePlan,
  togglePlanItem,
  updatePlan,
  updatePlanItem,
} = await import("../src/core/readingPlanStore.ts");

const ROOT = path.resolve(import.meta.dirname, "..");
const BOOKS = JSON.parse(readFileSync(path.join(ROOT, "public/data/rv1909/spa/index.json"), "utf8"));

async function clearAll() {
  await ensureReadingPlansLoaded();
  for (const plan of listPlans()) await deletePlan(plan.id);
}

const manualInput = (overrides = {}) => ({
  name: "Plan de prueba",
  description: "Lecturas diarias",
  startDate: "2026-12-30",
  durationDays: 10,
  passages: [
    { date: "2026-12-30", bookFile: "01", chapter: 1 },
    { date: "2026-12-31", bookFile: "01", chapter: 2 },
    { date: "2027-01-02", bookFile: "01", chapter: 3, startVerse: 1, endVerse: 5 },
  ],
  ...overrides,
});

/* ---------- Fechas locales y matriz mensual ---------- */

test("planes: utilidades de fechas locales (dayKey, addDays, diffDays, monthMatrix)", () => {
  assert.equal(dayKey(new Date(2026, 11, 30)), "2026-12-30");
  assert.equal(dayKey(new Date(2027, 0, 5)), "2027-01-05");
  assert.equal(addDays("2026-12-30", 2), "2027-01-01");
  assert.equal(addDays("2026-12-30", -30), "2026-11-30");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(diffDays("2026-12-30", "2027-01-02"), 3);
  assert.equal(diffDays("2027-01-02", "2026-12-30"), -3);
  assert.equal(isValidDayKey("2026-12-30"), true);
  assert.equal(isValidDayKey("2026-02-30"), false);
  assert.equal(isValidDayKey("2026-13-01"), false);
  assert.equal(isValidDayKey("30-12-2026"), false);
  assert.equal(formatDayLong("2026-12-30"), "30 de diciembre de 2026");
  assert.equal(formatDayShort("2026-12-30"), "30 dic");
  assert.equal(formatDayWithWeekday("2026-12-30"), "Miércoles, 30 de diciembre de 2026");
  assert.equal(formatMonthLabel(2026, 11), "Diciembre 2026");
  // Matriz de diciembre de 2026: el día 1 cae en martes → una celda nula delante (lunes).
  const dec = monthMatrix(2026, 11);
  assert.equal(dec[0][0], null);
  assert.equal(dec[0][1], "2026-12-01");
  assert.equal(dec[0][6], "2026-12-06");
  assert.equal(dec.flat().filter(Boolean).length, 31);
  assert.ok(dec.every((week) => week.length === 7));
  // Febrero de 2027 empieza en lunes y tiene 28 días (4 semanas exactas).
  const feb = monthMatrix(2027, 1);
  assert.equal(feb.length, 4);
  assert.equal(feb[0][0], "2027-02-01");
  assert.equal(feb[3][6], "2027-02-28");
});

/* ---------- Plantillas ---------- */

test("planes: plantillas integradas generan lecturas reales desde el índice de libros", () => {
  assert.equal(PLAN_TEMPLATES.length, 4);
  assert.equal(new Set(PLAN_TEMPLATES.map((t) => t.id)).size, 4, "ids de plantilla únicos");
  assert.equal(new Set(PLAN_TEMPLATES.map((t) => t.name)).size, 4, "nombres de plantilla únicos");
  assert.ok(
    PLAN_TEMPLATES.every((t) => typeof t.journeyType === "string" && t.journeyType.trim().length > 0),
    "cada plantilla declara su tipo de recorrido"
  );
  const totalChapters = BOOKS.reduce((sum, b) => sum + b.chapters.length, 0);
  assert.equal(totalChapters, 1189);

  const evangelios = getPlanTemplate("evangelios-30");
  const evDrafts = evangelios.build(BOOKS, "2026-12-30");
  assert.equal(evDrafts.length, 89, "Mateo+Marcos+Lucas+Juan = 89 capítulos");
  assert.equal(evDrafts[0].day, 0);
  assert.equal(evDrafts[0].bookFile, "40");
  assert.equal(evDrafts[evDrafts.length - 1].day, 29);
  assert.ok(evDrafts.every((d) => d.day >= 0 && d.day < 30));

  const salmos = getPlanTemplate("salmos-30");
  const salDrafts = salmos.build(BOOKS, "2026-12-30");
  assert.equal(salDrafts.length, 150);
  for (let day = 0; day < 30; day += 1) {
    assert.equal(salDrafts.filter((d) => d.day === day).length, 5, `5 salmos el día ${day}`);
  }

  const proverbios = getPlanTemplate("proverbios-31");
  const provDrafts = proverbios.build(BOOKS, "2026-12-30");
  assert.equal(provDrafts.length, 31);
  for (let day = 0; day < 31; day += 1) {
    const dayItems = provDrafts.filter((d) => d.day === day);
    assert.equal(dayItems.length, 1);
    assert.equal(dayItems[0].chapter, day + 1);
  }

  const biblia = getPlanTemplate("biblia-365");
  const bibDrafts = biblia.build(BOOKS, "2026-12-30");
  assert.equal(bibDrafts.length, 1189);
  assert.equal(bibDrafts[0].bookFile, "01");
  assert.equal(bibDrafts[bibDrafts.length - 1].bookFile, "66");
  assert.ok(bibDrafts.every((d) => d.day >= 0 && d.day < 365));
});

/* ---------- Escenario 13: crear y modificar planes ---------- */

test("planes 13: crear con plantilla y manual, validar y modificar (nombre, descripción, fecha, duración)", async () => {
  await clearAll();
  assert.equal(isReadingPlansLoaded(), true);

  // Validación
  assert.deepEqual(validatePlanInput(manualInput({ name: "  " }), BOOKS), ["El nombre del plan es obligatorio."]);
  assert.ok(validatePlanInput(manualInput({ startDate: "2026-02-30" }), BOOKS).some((e) => e.includes("fecha de inicio")));
  assert.ok(validatePlanInput(manualInput({ durationDays: 0 }), BOOKS).some((e) => e.includes("duración")));
  assert.ok(validatePlanInput(manualInput({ passages: [] }), BOOKS).some((e) => e.includes("al menos una lectura")));
  assert.ok(
    validatePlanInput(manualInput({ passages: [{ date: "2026-12-30", bookFile: "01", chapter: 999 }] }), BOOKS).some((e) =>
      e.includes("no existe")
    )
  );
  assert.ok(
    validatePlanInput(
      manualInput({ passages: [{ date: "2026-12-30", bookFile: "01", chapter: 1, startVerse: 10, endVerse: 2 }] }),
      BOOKS
    ).some((e) => e.includes("versículo final"))
  );
  assert.throws(() => buildPlanSchedule(manualInput({ name: "" }), BOOKS), /nombre/i);

  // Crear plantilla
  const { plan: tplPlan, items: tplItems } = await createPlan(
    { name: "Salmos en 30 días", description: "Plantilla", startDate: "2026-12-30", durationDays: 30, templateId: "salmos-30" },
    BOOKS
  );
  assert.equal(tplPlan.status, "active");
  assert.equal(tplPlan.templateId, "salmos-30");
  assert.equal(tplPlan.durationDays, 30);
  assert.equal(tplItems.length, 150);
  assert.equal(tplItems.filter((i) => i.date === "2026-12-30").length, 5);
  assert.ok(tplItems.every((i) => i.planId === tplPlan.id && i.status === "pending" && i.completedAt === null));
  assert.equal(tplItems.find((i) => i.bookFile === "19")?.bookName, "Salmos");

  // Crear manual
  const { plan, items } = await createPlan(manualInput(), BOOKS);
  assert.equal(plan.name, "Plan de prueba");
  assert.equal(items.length, 3);
  assert.equal(items[0].label, "Génesis 1");
  assert.equal(items[2].label, "Génesis 3:1-5");
  assert.equal(items[2].startVerse, 1);
  assert.equal(items[2].endVerse, 5);
  assert.equal(items[2].order, 0);

  // Modificar nombre y descripción
  const renamed = await updatePlan(plan.id, { name: "Plan renombrado", description: "Nueva descripción" });
  assert.equal(renamed?.name, "Plan renombrado");
  assert.equal(renamed?.description, "Nueva descripción");

  // Cambiar fecha de inicio desplaza las lecturas
  const shifted = await updatePlan(plan.id, { startDate: "2027-01-01" });
  assert.equal(shifted?.startDate, "2027-01-01");
  const shiftedItems = listPlanItems(plan.id);
  assert.deepEqual(shiftedItems.map((i) => i.date), ["2027-01-01", "2027-01-02", "2027-01-04"]);

  // Duración como metadato
  const longer = await updatePlan(plan.id, { durationDays: 20 });
  assert.equal(longer?.durationDays, 20);

  // Actualización inválida
  await assert.rejects(() => updatePlan(plan.id, { name: "" }), /nombre/i);
  await assert.rejects(() => updatePlan(plan.id, { startDate: "no-es-fecha" }), /fecha/i);

  // onPlansChanged se dispara en mutaciones
  let changes = 0;
  const unsub = onPlansChanged(() => {
    changes += 1;
  });
  await updatePlan(plan.id, { name: "Plan renombrado 2" });
  unsub();
  assert.ok(changes >= 1);
});

/* ---------- Escenario 14: múltiples pasajes por día ---------- */

test("planes 14: varios pasajes en la misma jornada (orden, añadir, editar y eliminar)", async () => {
  await clearAll();
  const input = manualInput({
    name: "Varios por día",
    passages: [
      { date: "2026-12-30", bookFile: "01", chapter: 1 },
      { date: "2026-12-30", bookFile: "19", chapter: 23 },
      { date: "2026-12-30", bookFile: "40", chapter: 5, startVerse: 1, endVerse: 12 },
      { date: "2026-12-31", bookFile: "20", chapter: 3 },
    ],
  });
  const { plan, items } = await createPlan(input, BOOKS);
  const day30 = items.filter((i) => i.date === "2026-12-30").sort((a, b) => a.order - b.order);
  assert.equal(day30.length, 3);
  assert.deepEqual(day30.map((i) => i.order), [0, 1, 2]);
  assert.deepEqual(day30.map((i) => i.label), ["Génesis 1", "Salmos 23", "Mateo 5:1-12"]);
  assert.equal(listTodayItems(items, "2026-12-30").length, 3);

  // Añadir otra lectura al mismo día → siguiente order
  const added = await addPlanItem(plan.id, { date: "2026-12-30", bookFile: "43", chapter: 3, startVerse: 16 }, BOOKS);
  assert.equal(added.order, 3);
  assert.equal(added.label, "Juan 3:16");
  assert.equal(added.startVerse, 16);
  assert.equal(added.endVerse, null);
  assert.equal(listPlanItems(plan.id).filter((i) => i.date === "2026-12-30").length, 4);

  // Editar lectura: cambiar de día recalcula el orden en el día destino y la etiqueta
  const moved = await updatePlanItem(added.id, { date: "2026-12-31", chapter: 4, startVerse: 1, endVerse: 3 }, BOOKS);
  assert.equal(moved?.date, "2026-12-31");
  assert.equal(moved?.order, 1);
  assert.equal(moved?.label, "Juan 4:1-3");
  assert.equal(listPlanItems(plan.id).filter((i) => i.date === "2026-12-31").length, 2);

  // Eliminar lectura
  assert.equal(await deletePlanItem(added.id), true);
  assert.equal(getPlanItem(added.id), undefined);
  assert.equal(listPlanItems(plan.id).length, 4);

  // Añadir lectura inválida
  await assert.rejects(() => addPlanItem(plan.id, { date: "2026-12-30", bookFile: "01", chapter: 0 }, BOOKS), /capítulo/i);
  await assert.rejects(() => addPlanItem("no-existe", { date: "2026-12-30", bookFile: "01", chapter: 1 }, BOOKS), /no existe/i);
});

/* ---------- Escenario 15: completar y desmarcar ---------- */

test("planes 15: completar y desmarcar lecturas manualmente (nunca automático) y estado derivado", async () => {
  await clearAll();
  const { plan, items } = await createPlan(
    manualInput({
      name: "Completar",
      passages: [
        { date: "2026-12-30", bookFile: "01", chapter: 1 },
        { date: "2026-12-30", bookFile: "01", chapter: 2 },
      ],
    }),
    BOOKS
  );
  assert.equal(plan.status, "active");
  assert.equal(items[0].completedManually, false);

  const first = await togglePlanItem(items[0].id, true, new Date("2026-12-30T10:00:00Z"));
  assert.equal(first?.status, "done");
  assert.equal(first?.completedManually, true);
  assert.equal(first?.completedAt, Date.parse("2026-12-30T10:00:00Z"));
  assert.equal(getPlan(plan.id)?.status, "active", "aún queda una lectura pendiente");

  // Toggle sin argumento alterna: segunda lectura completa el plan
  const second = await togglePlanItem(items[1].id);
  assert.equal(second?.status, "done");
  assert.equal(getPlan(plan.id)?.status, "completed", "plan completado cuando todas están hechas");

  // Desmarcar → vuelve a activo
  const undone = await togglePlanItem(items[0].id, false);
  assert.equal(undone?.status, "pending");
  assert.equal(undone?.completedAt, null);
  assert.equal(undone?.completedManually, false);
  assert.equal(getPlan(plan.id)?.status, "active");

  // Desmarcar en plan completado vuelve a activo y completar de nuevo lo cierra
  await togglePlanItem(items[0].id, true);
  assert.equal(getPlan(plan.id)?.status, "completed");
  await togglePlanItem(items[1].id, false);
  assert.equal(getPlan(plan.id)?.status, "active");
  await togglePlanItem(items[1].id, true);
  assert.equal(getPlan(plan.id)?.status, "completed");
  assert.equal(listCompletedPlans().length, 1);
  assert.equal(listActivePlans().length, 0);

  // Añadir una lectura pendiente a un plan completado lo reabre
  await addPlanItem(plan.id, { date: "2027-01-05", bookFile: "01", chapter: 3 }, BOOKS);
  assert.equal(getPlan(plan.id)?.status, "active");
});

/* ---------- Escenario 16: pausar y reanudar ---------- */

test("planes 16: pausar y reanudar planes (atrasadas en pausa no cuentan)", async () => {
  await clearAll();
  const { plan, items } = await createPlan(
    manualInput({
      name: "Pausable",
      startDate: "2026-12-20",
      durationDays: 10,
      passages: [
        { date: "2026-12-20", bookFile: "01", chapter: 1 },
        { date: "2026-12-30", bookFile: "01", chapter: 2 },
      ],
    }),
    BOOKS
  );
  const today = "2026-12-30";
  assert.equal(getPlanProgress(plan, items, today).overdue, 1);
  assert.equal(storeListOverdue(plan.id, today).length, 1);

  const paused = await storePausePlan(plan.id);
  assert.equal(paused?.status, "paused");
  assert.equal(storeListOverdue(plan.id, today).length, 0, "en pausa no hay atrasadas");
  assert.equal(getPlanProgressFor(plan.id, today)?.overdue, 0);
  assert.equal(listActivePlans().length, 0);

  // Pausar de nuevo es idempotente
  const again = await storePausePlan(plan.id);
  assert.equal(again?.status, "paused");

  const resumed = await storeResumePlan(plan.id);
  assert.equal(resumed?.status, "active");
  assert.equal(storeListOverdue(plan.id, today).length, 1);

  // Reanudar un plan completado (con todas hechas) lo deja completado
  await togglePlanItem(items[0].id, true);
  await togglePlanItem(items[1].id, true);
  assert.equal(getPlan(plan.id)?.status, "completed");
  assert.equal((await storeResumePlan(plan.id))?.status, "completed");
});

/* ---------- Escenario 17: progreso total y diario ---------- */

test("planes 17: progreso total y diario, siguiente lectura y próximas", async () => {
  await clearAll();
  const { plan, items } = await createPlan(
    manualInput({
      name: "Progreso",
      startDate: "2026-12-28",
      durationDays: 7,
      passages: [
        { date: "2026-12-28", bookFile: "01", chapter: 1 },
        { date: "2026-12-30", bookFile: "01", chapter: 2 },
        { date: "2026-12-30", bookFile: "01", chapter: 3 },
        { date: "2026-12-31", bookFile: "01", chapter: 4 },
        { date: "2027-01-01", bookFile: "01", chapter: 5 },
      ],
    }),
    BOOKS
  );
  const today = "2026-12-30";
  let prog = getPlanProgress(plan, items, today);
  assert.equal(prog.total, 5);
  assert.equal(prog.done, 0);
  assert.equal(prog.pending, 5);
  assert.equal(prog.overdue, 1);
  assert.equal(prog.percent, 0);
  assert.equal(prog.todayTotal, 2);
  assert.equal(prog.todayDone, 0);
  assert.equal(prog.nextOverdue?.label, "Génesis 1");
  assert.equal(prog.nextPending?.label, "Génesis 1", "la primera pendiente es la atrasada");

  const overdueItem = items.find((i) => i.date === "2026-12-28");
  const todayItem = items.find((i) => i.date === "2026-12-30" && i.order === 0);
  await togglePlanItem(overdueItem.id, true);
  await togglePlanItem(todayItem.id, true);
  prog = getPlanProgressFor(plan.id, today);
  assert.equal(prog.done, 2);
  assert.equal(prog.pending, 3);
  assert.equal(prog.overdue, 0);
  assert.equal(prog.percent, 40);
  assert.equal(prog.todayTotal, 2);
  assert.equal(prog.todayDone, 1);
  assert.equal(prog.nextOverdue, null);
  assert.equal(prog.nextPending?.date, today);
  assert.equal(nextReading(plan, listPlanItems(plan.id), today)?.label, "Génesis 3");
  assert.equal(storeListToday(plan.id, today).length, 2);
  assert.equal(storeListToday(undefined, today).length, 2);
  assert.equal(getPlanProgressFor("no-existe"), null);

  // Completar todo → 100% y sin próxima
  for (const item of listPlanItems(plan.id)) {
    if (item.status === "pending") await togglePlanItem(item.id, true);
  }
  const done = getPlanProgressFor(plan.id, today);
  assert.equal(done.percent, 100);
  assert.equal(done.overdue, 0);
  assert.equal(nextReading(getPlan(plan.id), listPlanItems(plan.id), today), null);
});

/* ---------- Escenario 18: lecturas atrasadas ---------- */

test("planes 18: lecturas atrasadas por plan y globales, y resumen de Home", async () => {
  await clearAll();
  const today = "2026-12-30";
  const a = await createPlan(
    manualInput({
      name: "A",
      startDate: "2026-12-26",
      passages: [
        { date: "2026-12-26", bookFile: "01", chapter: 1 },
        { date: "2026-12-29", bookFile: "01", chapter: 2 },
        { date: "2026-12-30", bookFile: "01", chapter: 3 },
        { date: "2027-01-02", bookFile: "01", chapter: 4 },
      ],
    }),
    BOOKS
  );
  const b = await createPlan(
    manualInput({
      name: "B",
      startDate: "2026-12-27",
      passages: [
        { date: "2026-12-27", bookFile: "02", chapter: 1 },
        { date: "2026-12-31", bookFile: "02", chapter: 2 },
      ],
    }),
    BOOKS
  );
  // Completar una atrasada de A
  const aOverdue = a.items.find((i) => i.date === "2026-12-26");
  await togglePlanItem(aOverdue.id, true);

  assert.deepEqual(
    storeListOverdue(a.plan.id, today).map((i) => i.label),
    ["Génesis 2"]
  );
  assert.deepEqual(
    storeListOverdue(b.plan.id, today).map((i) => i.label),
    ["Éxodo 1"]
  );
  assert.equal(storeListOverdue(undefined, today).length, 2);
  assert.equal(listOverdueItems(a.items, today).length, 2, "la función pura cuenta pendientes con fecha < hoy");

  // Pausar B excluye sus atrasadas del global y de Home
  await storePausePlan(b.plan.id);
  assert.equal(storeListOverdue(undefined, today).length, 1);

  const summary = getHomePlanSummary(today);
  assert.equal(summary.activePlan?.id, a.plan.id);
  assert.equal(summary.pausedPlan?.id, b.plan.id);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.total, 4);
  assert.equal(summary.done, 1);
  assert.equal(summary.percent, 25);
  assert.equal(summary.todayTotal, 1);
  assert.equal(summary.todayDone, 0);
  assert.equal(summary.nextItem?.label, "Génesis 3", "primero la lectura de hoy");
  assert.equal(summary.completedCount, 0);

  // Sin lectura de hoy, la próxima es la atrasada
  const c = await createPlan(
    manualInput({
      name: "C",
      startDate: "2026-12-28",
      passages: [{ date: "2026-12-28", bookFile: "19", chapter: 1 }],
    }),
    BOOKS
  );
  await storePausePlan(a.plan.id);
  const summary2 = getHomePlanSummary(today);
  assert.equal(summary2.activePlan?.id, c.plan.id);
  assert.equal(summary2.nextItem?.label, "Salmos 1");
  assert.equal(summary2.nextItem?.date, "2026-12-28");

  // Función pura de resumen
  const pure = summarizeHomePlans([], [], today);
  assert.equal(pure.activePlan, null);
  assert.equal(pure.total, 0);
  assert.equal(pure.overdueCount, 0);
  assert.equal(pure.nextItem, null);
  assert.deepEqual(
    sortPlans([{ ...a.plan, status: "completed" }, { ...b.plan, status: "active" }, { ...c.plan, status: "paused" }]).map(
      (p) => p.status
    ),
    ["active", "paused", "completed"]
  );
});

/* ---------- Escenario 19: calendario mensual y distinción plan vs actividad ---------- */

test("planes 19: calendario mensual distingue cumplimiento del plan y actividad lectora real", async () => {
  await clearAll();
  const today = "2026-12-30";
  const { plan, items } = await createPlan(
    manualInput({
      name: "Calendario",
      startDate: "2026-12-28",
      durationDays: 10,
      passages: [
        { date: "2026-12-28", bookFile: "01", chapter: 1 },
        { date: "2026-12-28", bookFile: "01", chapter: 2 },
        { date: "2026-12-29", bookFile: "01", chapter: 3 },
        { date: "2026-12-30", bookFile: "01", chapter: 4 },
        { date: "2026-12-30", bookFile: "01", chapter: 5 },
        { date: "2026-12-31", bookFile: "01", chapter: 6 },
      ],
    }),
    BOOKS
  );
  // 28 dic (pasado): 1 de 2 hecha → atrasada. 29 dic: completa. 30 dic (hoy): 1 de 2 → parcial. 31 dic: pendiente.
  await togglePlanItem(items.find((i) => i.date === "2026-12-28" && i.chapter === 1).id, true);
  await togglePlanItem(items.find((i) => i.date === "2026-12-29").id, true);
  await togglePlanItem(items.find((i) => i.date === "2026-12-30" && i.chapter === 4).id, true);
  const freshItems = listPlanItems(plan.id);

  const activityByDate = {
    "2026-12-28": { readingMs: 600000, studyMs: 120000, sessions: 1 },
    "2026-12-30": { readingMs: 300000, studyMs: 0, sessions: 1 },
    "2026-12-25": { readingMs: 0, studyMs: 0, sessions: 0 },
  };
  const view = getMonthView([plan], freshItems, 2026, 11, activityByDate, today);
  assert.equal(view.year, 2026);
  assert.equal(view.month, 11);
  assert.equal(view.label, "Diciembre 2026");
  assert.equal(view.planDays, 4);
  assert.equal(view.activityDays, 2);
  const days = view.weeks.flat().filter(Boolean);
  const byDate = Object.fromEntries(days.map((d) => [d.date, d]));

  // Cumplimiento
  assert.equal(byDate["2026-12-28"].status, "overdue");
  assert.equal(byDate["2026-12-28"].done, 1);
  assert.equal(byDate["2026-12-28"].total, 2);
  assert.equal(byDate["2026-12-28"].overdue, 1);
  assert.equal(byDate["2026-12-29"].status, "done");
  assert.equal(byDate["2026-12-30"].status, "partial");
  assert.equal(byDate["2026-12-30"].done, 1);
  assert.equal(byDate["2026-12-30"].overdue, 0, "hoy nunca es atrasado");
  assert.equal(byDate["2026-12-30"].isToday, true);
  assert.equal(byDate["2026-12-31"].status, "pending");
  assert.equal(byDate["2026-12-27"].status, "none");
  // Actividad real separada del cumplimiento
  assert.equal(byDate["2026-12-28"].activity.hasActivity, true);
  assert.equal(byDate["2026-12-28"].activity.readingMs, 600000);
  assert.equal(byDate["2026-12-29"].activity.hasActivity, false, "cumplido sin actividad registrada");
  assert.equal(byDate["2026-12-30"].activity.hasActivity, true);
  assert.equal(byDate["2026-12-25"].activity.hasActivity, false);
  assert.equal(byDate["2026-12-25"].status, "none");

  // Día pasado con lectura pendiente → atrasado (si el plan está activo)
  const past = getMonthView([plan], freshItems, 2027, 0, {}, "2027-01-05");
  const pastDays = Object.fromEntries(past.weeks.flat().filter(Boolean).map((d) => [d.date, d]));
  // Las lecturas del plan son de diciembre, así que enero queda sin lecturas del plan
  assert.equal(pastDays["2027-01-01"].status, "none");
  const decView = getMonthView([plan], freshItems, 2026, 11, {}, "2027-01-05");
  const decDays = Object.fromEntries(decView.weeks.flat().filter(Boolean).map((d) => [d.date, d]));
  assert.equal(decDays["2026-12-31"].status, "overdue");
  assert.equal(decDays["2026-12-28"].status, "overdue", "parcial pasada con pendientes = atrasada");

  // En pausa no se marca atrasado
  const pausedView = getMonthView([{ ...plan, status: "paused" }], freshItems, 2026, 11, {}, "2027-01-05");
  const pausedDays = Object.fromEntries(pausedView.weeks.flat().filter(Boolean).map((d) => [d.date, d]));
  assert.equal(pausedDays["2026-12-31"].status, "pending");

  // Navegación entre meses con cambio de año
  const jan = getMonthView([plan], freshItems, 2027, 0, activityByDate, "2027-01-05");
  assert.equal(jan.label, "Enero 2027");
  assert.equal(jan.planDays, 0);
  assert.equal(jan.activityDays, 0);

  // getMonthViewFor tolera que reading_daily_stats no exista en el almacén
  const storeView = await getMonthViewFor(2026, 11, plan.id, today);
  assert.equal(storeView.planDays, 4);
  assert.equal(storeView.activityDays, 0);
  const storeViewAll = await getMonthViewFor(2026, 11, undefined, today);
  assert.equal(storeViewAll.planDays, 4);
});

/* ---------- Persistencia, borrado en cascada y normalización ---------- */

test("planes: persistencia en el almacén, borrado en cascada, normalización e IDs únicos", async () => {
  await clearAll();
  const { plan, items } = await createPlan(manualInput({ name: "Persistente" }), BOOKS);
  const stored = JSON.parse(storage.getItem("bbs-vault-fallback") || "{}");
  assert.equal(stored.reading_plans?.[plan.id]?.name, "Persistente");
  assert.equal(Object.keys(stored.reading_plan_items || {}).length, items.length);
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, "IDs únicos");

  // Recargar desde el almacén mantiene plan y lecturas
  await reloadReadingPlans();
  assert.equal(getPlan(plan.id)?.name, "Persistente");
  assert.equal(listPlanItems(plan.id).length, items.length);

  // Borrado en cascada
  assert.equal(await deletePlan(plan.id), true);
  assert.equal(getPlan(plan.id), undefined);
  assert.equal(listPlanItems(plan.id).length, 0);
  const after = JSON.parse(storage.getItem("bbs-vault-fallback") || "{}");
  assert.equal(after.reading_plans?.[plan.id], undefined);
  assert.equal(Object.keys(after.reading_plan_items || {}).length, 0);
  assert.equal(await deletePlan("no-existe"), false);

  // Normalización defensiva
  assert.equal(normalizePlan(null), null);
  assert.equal(normalizePlan({ id: "", name: "X", startDate: "2026-12-30", durationDays: 3 }), null);
  assert.equal(normalizePlan({ id: "p", name: "X", startDate: "2026-02-30", durationDays: 3 }), null);
  assert.equal(normalizePlan({ id: "p", name: "X", startDate: "2026-12-30", durationDays: 0 }), null);
  const np = normalizePlan({
    id: "p1",
    name: "  Normalizado  ",
    description: 42,
    startDate: "2026-12-30",
    durationDays: "5",
    status: "raro",
    createdAt: "2026-12-01T00:00:00.000Z",
  });
  assert.equal(np.name, "Normalizado");
  assert.equal(np.description, "");
  assert.equal(np.durationDays, 5);
  assert.equal(np.status, "active");
  assert.equal(np.updatedAt, np.createdAt);
  assert.equal(np.templateId, undefined);

  assert.equal(normalizePlanItem({ id: "i", planId: "p", date: "mala", bookFile: "01", chapter: 1 }), null);
  assert.equal(normalizePlanItem({ id: "i", planId: "p", date: "2026-12-30", bookFile: "", chapter: 1 }), null);
  const ni = normalizePlanItem({
    id: "i1",
    planId: "p1",
    date: "2026-12-30",
    order: -5,
    bookFile: "01",
    chapter: 2,
    startVerse: "3",
    endVerse: 1,
    status: "done",
    completedAt: 123,
  });
  assert.equal(ni.order, 0);
  assert.equal(ni.bookName, "01");
  assert.equal(ni.startVerse, 3);
  assert.equal(ni.endVerse, 3, "endVerse menor que startVerse se iguala");
  assert.equal(ni.label, "01 2:3");
  assert.equal(ni.status, "done");
  assert.equal(ni.completedAt, 123);
  assert.equal(ni.completedManually, true);
  const niPending = normalizePlanItem({ id: "i2", planId: "p1", date: "2026-12-30", bookFile: "01", chapter: 1 });
  assert.equal(niPending.status, "pending");
  assert.equal(niPending.completedAt, null);
  assert.equal(niPending.completedManually, false);
  assert.equal(niPending.label, "01 1");

  // Helpers puros de estado y etiquetas
  assert.equal(passageLabel("Génesis", 1), "Génesis 1");
  assert.equal(passageLabel("Génesis", 1, 5), "Génesis 1:5");
  assert.equal(passageLabel("Génesis", 1, 5, 8), "Génesis 1:5-8");
  const now = new Date("2026-12-30T12:00:00Z");
  const paused = pausePlan(np, now);
  assert.equal(paused.status, "paused");
  assert.equal(pausePlan(paused, now), paused, "pausar dos veces no cambia");
  assert.equal(resumePlan(paused, now).status, "active");
  assert.equal(completePlanIfDone(np, [], now), np, "sin lecturas no se completa");
  assert.equal(todayKey(new Date(2026, 11, 30, 23, 59)), "2026-12-30");
});
