// Lógica pura de Inicio (saludo, racha de 7 días, lectura en papel) y catálogo de Recursos.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStreakWeek,
  dayPointHasActivity,
  greetingForDate,
  greetingForHour,
  greetingPeriod,
} from "../src/core/homeDashboard.ts";
import {
  createPaperTimer,
  elapsedPaperMs,
  finishPaperTimer,
  formatClock,
  PAPER_MIN_SESSION_MS,
  pausePaperTimer,
  resumePaperTimer,
  startPaperTimer,
} from "../src/core/paperReading.ts";
import { RESOURCES, resourceById } from "../src/core/resources.ts";

test("inicio: saludo según la hora del dispositivo", () => {
  assert.equal(greetingPeriod(4), "evening");
  assert.equal(greetingPeriod(5), "morning");
  assert.equal(greetingPeriod(11), "morning");
  assert.equal(greetingPeriod(12), "afternoon");
  assert.equal(greetingPeriod(19), "afternoon");
  assert.equal(greetingPeriod(20), "evening");
  assert.equal(greetingPeriod(0), "evening");
  assert.equal(greetingForHour(9), "Buenos días");
  assert.equal(greetingForHour(15), "Buenas tardes");
  assert.equal(greetingForHour(22), "Buenas noches");
  assert.equal(greetingForDate(new Date(2027, 0, 1, 8, 30)), "Buenos días");
  assert.equal(greetingForDate(new Date(2027, 0, 1, 18, 0)), "Buenas tardes");
  assert.equal(greetingForDate(new Date(2027, 0, 1, 23, 59)), "Buenas noches");
});

test("inicio: semana de racha de 7 días con actividad real (sin inventar días)", () => {
  const empty = buildStreakWeek([], "2027-01-01");
  assert.equal(empty.length, 7);
  assert.deepEqual(
    empty.map((d) => d.date),
    ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]
  );
  assert.ok(empty.every((d) => d.active === false));
  assert.equal(empty[6].isToday, true);
  assert.equal(empty[6].label, "V");

  const series = [
    { date: "2026-12-26", readingMs: 0, studyMs: 0, sessions: 0, wordsExposed: 0, versesExposed: 0 },
    { date: "2026-12-27", readingMs: 120000, studyMs: 0, sessions: 1, wordsExposed: 0, versesExposed: 10 },
    { date: "2026-12-28", readingMs: 0, studyMs: 0, sessions: 0, wordsExposed: 0, versesExposed: 0 },
    { date: "2026-12-29", readingMs: 0, studyMs: 60000, sessions: 0, wordsExposed: 0, versesExposed: 0 },
    { date: "2026-12-30", readingMs: 0, studyMs: 0, sessions: 0, wordsExposed: 0, versesExposed: 0 },
    { date: "2026-12-31", readingMs: 5000, studyMs: 0, sessions: 0, wordsExposed: 0, versesExposed: 0 },
    { date: "2027-01-01", readingMs: 0, studyMs: 0, sessions: 0, wordsExposed: 0, versesExposed: 0 },
  ];
  const week = buildStreakWeek(series, "2027-01-01");
  assert.deepEqual(
    week.map((d) => d.active),
    [false, true, false, true, false, true, false]
  );
  assert.equal(dayPointHasActivity(series[1]), true);
  assert.equal(dayPointHasActivity(series[0]), false);
  assert.equal(dayPointHasActivity(null), false);
});

test("lectura en papel: cronómetro iniciar, pausar, reanudar y finalizar", () => {
  let timer = createPaperTimer();
  assert.equal(timer.status, "idle");
  assert.equal(elapsedPaperMs(timer, 5000), 0);

  timer = startPaperTimer(1000);
  assert.equal(timer.status, "running");
  assert.equal(elapsedPaperMs(timer, 4000), 3000);
  assert.equal(formatClock(3000), "00:03");
  assert.equal(formatClock(65000), "01:05");
  assert.equal(formatClock(3661000), "1:01:01");

  // Pausar congela el tiempo activo.
  timer = pausePaperTimer(timer, 6000);
  assert.equal(timer.status, "paused");
  assert.equal(elapsedPaperMs(timer, 60000), 5000);
  // Reanudar continúa desde el acumulado (no cuenta la pausa).
  timer = resumePaperTimer(timer, 60000);
  assert.equal(timer.status, "running");
  assert.equal(elapsedPaperMs(timer, 63000), 8000);
  // Pausar de nuevo y finalizar: 8 s activos, sin contar la pausa.
  timer = pausePaperTimer(timer, 63000);
  const { totalMs, session } = finishPaperTimer(timer, 90000, "rs_paper_test");
  assert.equal(totalMs, 8000);
  assert.ok(session);
  assert.equal(session.id, "rs_paper_test");
  assert.equal(session.startedAt, 1000);
  assert.equal(session.endedAt, 90000);
  assert.equal(session.readingMs, 8000);
  assert.equal(session.studyMs, 0);
  assert.equal(session.open, false);
  assert.equal(session.interrupted, false);
  assert.deepEqual(session.chapters, []);
  assert.deepEqual(session.books, []);
});

test("lectura en papel: sesiones demasiado cortas no se guardan", () => {
  let timer = startPaperTimer(1000);
  timer = pausePaperTimer(timer, 1000 + PAPER_MIN_SESSION_MS - 1);
  const result = finishPaperTimer(timer, 5000, "rs_short");
  assert.equal(result.totalMs, PAPER_MIN_SESSION_MS - 1);
  assert.equal(result.session, null);
  // Sin iniciar tampoco hay sesión.
  assert.equal(finishPaperTimer(createPaperTimer(), 10000, "rs_idle").session, null);
});

test("recursos: exactamente las seis categorías indicadas", () => {
  assert.deepEqual(
    RESOURCES.map((r) => r.name),
    ["Teología Sistemática", "Apologética", "Mapas", "Libros", "Línea de tiempo", "Vídeos"]
  );
  assert.equal(new Set(RESOURCES.map((r) => r.id)).size, 6);
  assert.equal(resourceById("mapas")?.moduleAction, "module:mapas");
  assert.equal(resourceById("no-existe"), undefined);
});
