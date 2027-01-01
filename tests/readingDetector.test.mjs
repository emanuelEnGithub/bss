// Pruebas del detector de lectura (motor puro, reloj falso) y del store de sesiones/agregados.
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
  DEFAULT_DETECTOR_CONFIG,
  configureReadingDetector,
  getDetectorConfig,
  resetReadingDetectorConfig,
  createReadingDetector,
  countWords,
} = await import("../src/core/readingDetector.ts");
const {
  aggregateDailyStats,
  closeSession,
  ensureReadingSessionsLoaded,
  getDailyStats,
  getOpenSession,
  getSession,
  listDailyStats,
  listSessions,
  rebuildDailyStats,
  recoverInterruptedSessions,
  reloadReadingSessions,
  saveSession,
} = await import("../src/core/readingSessionStore.ts");

function localTime(y, m, d, h = 0, min = 0, s = 0) {
  return new Date(y, m - 1, d, h, min, s).getTime();
}

function verse(n, words = 10, chapter = 1, bookFile = "01") {
  const id = `${bookFile}-${chapter}-${n}`;
  return { id, bookFile, chapter, verse: n, words, ratio: 1 };
}

function makeDetector(start, extra = {}) {
  let t = start;
  const det = createReadingDetector({
    now: () => t,
    config: { tickMs: 1000, windowMs: 30000, minExposureMs: 1500, inactivityMs: 45000, minWpm: 80, maxWpm: 500, hysteresisMs: 2000, ...extra.config },
    idFactory: extra.idFactory || ((at) => `s-${at}`),
  });
  return {
    det,
    get t() {
      return t;
    },
    set t(v) {
      t = v;
    },
    advance(ms) {
      t += ms;
      return t;
    },
    openChapter(chapter = 1, bookFile = "01") {
      det.onView("lectura", t);
      det.onChapterChanged({ bookFile, chapter }, t);
      return det;
    },
    readStep(fragment, stepMs = 1000) {
      t += stepMs;
      det.feed({ visible: fragment ? [fragment] : [] }, t);
      return det.tick(t);
    },
  };
}

const START = localTime(2026, 12, 30, 10, 0, 0);

test("configuración centralizada: defaults del contrato y configure/get", () => {
  assert.equal(DEFAULT_DETECTOR_CONFIG.tickMs, 1000);
  assert.equal(DEFAULT_DETECTOR_CONFIG.windowMs, 30000);
  assert.equal(DEFAULT_DETECTOR_CONFIG.minExposureMs, 1500);
  assert.equal(DEFAULT_DETECTOR_CONFIG.inactivityMs, 45000);
  assert.equal(DEFAULT_DETECTOR_CONFIG.minWpm, 80);
  assert.equal(DEFAULT_DETECTOR_CONFIG.maxWpm, 500);
  resetReadingDetectorConfig();
  const changed = configureReadingDetector({ windowMs: 20000, minWpm: 60 });
  assert.equal(changed.windowMs, 20000);
  assert.equal(changed.minWpm, 60);
  assert.equal(getDetectorConfig().windowMs, 20000);
  assert.equal(getDetectorConfig().tickMs, 1000);
  resetReadingDetectorConfig();
  assert.equal(getDetectorConfig().windowMs, 30000);
});

test("countWords: tokens con al menos una letra", () => {
  assert.equal(countWords("En el principio crió Dios los cielos y la tierra."), 10);
  assert.equal(countWords("Salmo 23:1 — Jehová es mi pastor"), 5);
  assert.equal(countWords("123 456"), 0);
  assert.equal(countWords(""), 0);
});

test("1. abrir capítulo y dejarlo sin leer: IDLE, sin tiempo de lectura ni sesión", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.feed({ visible: [verse(1, 20)] }, h.t);
  for (let i = 0; i < 60; i += 1) h.readStep(verse(1, 20));
  const status = h.det.getStatus();
  assert.equal(status.state, "IDLE");
  assert.equal(status.active, false);
  assert.equal(status.sessionId, null);
  assert.equal(h.det.getSession(), null);
  assert.equal(h.det.getSnapshot(h.t).wordsInWindow, 0);
});

test("2. lectura con desplazamiento progresivo: READING, WPM plausible y palabras nuevas", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  let current = 1;
  for (let i = 1; i <= 36; i += 1) {
    h.t += 1000;
    if (i % 3 === 0) {
      current += 1;
      h.det.feed({ visible: [verse(current, 10)] }, h.t);
    }
    h.det.tick(h.t);
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.ok(snap.session, "hay sesión en curso");
  assert.ok(snap.session.wordsExposed >= 50, `palabras expuestas: ${snap.session.wordsExposed}`);
  assert.ok(snap.session.versesExposed >= 6, `versículos expuestos: ${snap.session.versesExposed}`);
  assert.ok(snap.session.readingMs > 15000);
  assert.ok(snap.session.wpmSamples > 0, "hay muestras de WPM");
  assert.ok(snap.session.wpmAvg >= 80 && snap.session.wpmAvg <= 500, `WPM medio: ${snap.session.wpmAvg}`);
  assert.deepEqual(snap.session.chapters, ["01:1"]);
  assert.deepEqual(snap.session.books, ["01"]);
  assert.ok(h.det.getTransitions().some((tr) => tr.state === "READING"));
});

test("3. lectura lenta: no se descarta y mantiene READING sin muestras de WPM", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  let current = 1;
  h.det.feed({ visible: [verse(current, 2)] }, h.t);
  for (let i = 1; i <= 40; i += 1) {
    h.t += 1000;
    if (i % 8 === 0) {
      current += 1;
      h.det.feed({ visible: [verse(current, 2)] }, h.t);
    }
    h.det.tick(h.t);
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.ok(snap.session.wordsExposed >= 6);
  assert.equal(snap.session.wpmSamples, 0, "ventanas lentas (<80 WPM) no se usan como muestra");
  assert.equal(snap.session.wpmAvg, null);
  assert.ok(snap.windowWpm !== null && snap.windowWpm < 80, `WPM actual lento: ${snap.windowWpm}`);
});

test("4. permanecer varios minutos en el mismo pasaje: sigue READING, nunca INACTIVE", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  const v = verse(1, 8);
  h.det.feed({ visible: [v] }, h.t);
  let sawInactive = false;
  for (let i = 0; i < 240; i += 1) {
    const snap = h.readStep(v);
    if (snap.state === "INACTIVE") sawInactive = true;
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(sawInactive, false);
  assert.equal(snap.state, "READING");
  assert.ok(snap.session.readingMs >= 230000, `readingMs: ${snap.session.readingMs}`);
  assert.equal(snap.session.versesExposed, 1);
  assert.equal(snap.session.wordsExposed, 8);
});

test("5. desplazarse rápido: no cuenta como lectura ni expone palabras", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  for (let i = 0; i < 12; i += 1) {
    h.t += 100;
    const snap0 = h.det.feed({ visible: [verse(i + 1, 15)], scrollDeltaPx: 900 }, h.t);
    const snap = h.det.tick(h.t);
    assert.notEqual(snap.state, "READING");
    assert.equal(snap.wordsInWindow, 0);
    void snap0;
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "IDLE");
  assert.equal(snap.session, null);
  assert.equal(snap.exposedVerses, 0);
  assert.equal(snap.engaged, false);
});

test("6. abrir herramientas de estudio: STUDYING y studyMs separado de readingMs", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  for (let i = 0; i < 6; i += 1) h.readStep(verse(1, 10));
  assert.equal(h.det.getStatus().state, "READING");
  const beforeReading = h.det.getSession().readingMs;
  h.det.onStudyTool(true, h.t);
  assert.equal(h.det.getStatus().state, "STUDYING");
  for (let i = 0; i < 8; i += 1) {
    h.t += 1000;
    h.det.tick(h.t);
  }
  let snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "STUDYING");
  assert.ok(snap.session.studyMs >= 7000, `studyMs: ${snap.session.studyMs}`);
  assert.equal(snap.session.readingMs, beforeReading, "el tiempo de estudio no suma lectura");
  assert.ok(snap.session.readingMs > 0);
  h.det.onStudyTool(false, h.t);
  assert.equal(h.det.getStatus().state, "IDLE");
  snap = h.det.getSnapshot(h.t);
  assert.equal(snap.session.studyMs, 8000);
});

test("7. regresar al lector: vuelve a READING tras histéresis en la misma sesión", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  for (let i = 0; i < 6; i += 1) h.readStep(verse(1, 10));
  const sessionId = h.det.getSession().id;
  const readingBefore = h.det.getSession().readingMs;
  h.det.onStudyTool(true, h.t);
  for (let i = 0; i < 3; i += 1) {
    h.t += 1000;
    h.det.tick(h.t);
  }
  h.det.onStudyTool(false, h.t);
  const first = h.readStep(verse(1, 10));
  assert.equal(first.state, "IDLE", "no entra en READING en el primer tick");
  h.readStep(verse(1, 10));
  const back = h.readStep(verse(1, 10));
  assert.equal(back.state, "READING");
  assert.equal(back.sessionId, sessionId, "misma sesión");
  const afterTick = h.readStep(verse(1, 10));
  assert.ok(afterTick.session.readingMs > readingBefore);
  assert.ok(back.session.studyMs >= 3000);
});

test("8. cambiar de capítulo durante la sesión: ambos capítulos, sin duplicar ni romper la sesión", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  for (let i = 0; i < 12; i += 1) {
    h.t += 1000;
    if (i % 3 === 0) h.det.feed({ visible: [verse(i / 3 + 1, 10, 1)] }, h.t);
    h.det.tick(h.t);
  }
  const first = h.det.getSnapshot(h.t);
  assert.equal(first.state, "READING");
  const sessionId = first.sessionId;
  const wordsCh1 = first.session.wordsExposed;
  h.det.onChapterChanged({ bookFile: "01", chapter: 2 }, h.t);
  for (let i = 0; i < 12; i += 1) {
    h.t += 1000;
    if (i % 3 === 0) h.det.feed({ visible: [verse(i / 3 + 1, 10, 2)] }, h.t);
    h.det.tick(h.t);
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.equal(snap.sessionId, sessionId, "la sesión no se rompe");
  assert.deepEqual(snap.session.chapters.slice().sort(), ["01:1", "01:2"]);
  assert.equal(new Set(snap.session.chapters).size, snap.session.chapters.length, "sin duplicados");
  assert.deepEqual(snap.session.books, ["01"]);
  assert.ok(snap.session.wordsExposed > wordsCh1);
  assert.ok(snap.session.versesExposed >= 4);
});

test("9. bloquear pantalla (app oculta): INACTIVE, suspende el registro y reanuda al volver", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  for (let i = 0; i < 8; i += 1) h.readStep(verse(1, 10));
  const before = h.det.getSession();
  assert.equal(before.open, true);
  const hiddenAt = h.t;
  const hidden = h.det.onVisibility(false, hiddenAt);
  assert.equal(hidden.state, "INACTIVE");
  assert.equal(hidden.session.heartbeatAt, hiddenAt);
  for (let i = 0; i < 30; i += 1) {
    h.t += 1000;
    h.det.tick(h.t);
  }
  const suspended = h.det.getSession();
  assert.equal(suspended.readingMs, before.readingMs, "no acumula mientras está oculta");
  assert.equal(suspended.studyMs, before.studyMs);
  assert.equal(h.det.getStatus().state, "INACTIVE");
  h.det.onVisibility(true, h.t);
  assert.equal(h.det.getStatus().state, "IDLE");
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  h.readStep(verse(1, 10));
  h.readStep(verse(1, 10));
  const resumed = h.readStep(verse(1, 10));
  assert.equal(resumed.state, "READING");
  assert.equal(resumed.sessionId, before.id, "reanuda la misma sesión");
  const afterResume = h.readStep(verse(1, 10));
  assert.ok(afterResume.session.readingMs <= before.readingMs + 3000, "no cuenta el hueco oculto");
});

test("10. segundo plano: suspende, tolera pausa breve y reanuda sin contar el hueco", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  for (let i = 0; i < 6; i += 1) h.readStep(verse(1, 10));
  const readingMs = h.det.getSession().readingMs;
  h.det.feed({ appVisible: false }, h.t);
  assert.equal(h.det.getStatus().state, "INACTIVE");
  h.t += 60000;
  h.det.tick(h.t);
  assert.equal(h.det.getStatus().state, "INACTIVE");
  h.det.feed({ appVisible: true }, h.t);
  assert.equal(h.det.getStatus().state, "IDLE");
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  h.readStep(verse(1, 10));
  h.readStep(verse(1, 10));
  const back = h.readStep(verse(1, 10));
  assert.equal(back.state, "READING");
  const afterResume = h.readStep(verse(1, 10));
  assert.ok(afterResume.session.readingMs >= readingMs && afterResume.session.readingMs <= readingMs + 4000);
});

test("11. cierre inesperado: recuperación cierra en heartbeatAt, interrupted y sin prolongar", async () => {
  await ensureReadingSessionsLoaded();
  const start = localTime(2026, 12, 30, 11, 0, 0);
  const h = makeDetector(start, { idFactory: () => "crash-session-1" });
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(1, 10)] }, h.t);
  for (let i = 0; i < 10; i += 1) h.readStep(verse(1, 10));
  const flushed = h.det.flush(h.t);
  assert.ok(flushed.open);
  const heartbeatAt = flushed.heartbeatAt;
  await saveSession(flushed);
  // Simula cierre inesperado: no se llama a endSession; el latido queda viejo.
  const recovered = await recoverInterruptedSessions(heartbeatAt + 120000);
  const rec = recovered.find((s) => s.id === "crash-session-1");
  assert.ok(rec, "sesión recuperada");
  assert.equal(rec.open, false);
  assert.equal(rec.interrupted, true);
  assert.equal(rec.endedAt, heartbeatAt, "cierra en el último latido, no en el momento de recuperar");
  assert.ok(rec.endedAt - rec.startedAt <= heartbeatAt - start);
  assert.equal(getOpenSession(), undefined, "no queda ninguna sesión abierta");
  const stored = getSession("crash-session-1");
  assert.equal(stored.open, false);
  assert.equal(stored.interrupted, true);
  const day = listDailyStats().find((d) => d.date === "2026-12-30");
  assert.ok(day && day.readingMs > 0);
});

test("12. recuperar sesión interrumpida: latido reciente se reanuda sin duplicar y nunca hay dos abiertas", async () => {
  await ensureReadingSessionsLoaded();
  const base = localTime(2026, 12, 30, 12, 0, 0);
  const recent = {
    id: "resume-session-1",
    startedAt: base,
    endedAt: null,
    updatedAt: base + 5000,
    heartbeatAt: base + 5000,
    open: true,
    interrupted: false,
    readingMs: 4000,
    studyMs: 0,
    wordsExposed: 20,
    versesExposed: 2,
    chapters: ["01:1"],
    books: ["01"],
    wpmAvg: 150,
    wpmSamples: 2,
  };
  const stale = { ...recent, id: "stale-session-1", startedAt: base - 60000, heartbeatAt: base - 50000, updatedAt: base - 50000 };
  await saveSession(recent);
  await saveSession(stale);
  const closed = await recoverInterruptedSessions(base + 8000, { freshMs: 10000 });
  assert.deepEqual(closed.map((s) => s.id), ["stale-session-1"]);
  const open = getOpenSession();
  assert.equal(open?.id, "resume-session-1");
  // Llamar de nuevo no duplica ni cierra la reanudable.
  const again = await recoverInterruptedSessions(base + 9000, { freshMs: 10000 });
  assert.deepEqual(again, []);
  assert.equal(listSessions().filter((s) => s.id === "resume-session-1").length, 1);
  assert.equal(listSessions().filter((s) => s.open).length, 1);
  // Reanudar la misma sesión en un detector nuevo y cerrarla al terminar.
  const h = makeDetector(base + 9000);
  h.det.resumeSession(open, base + 9000);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  h.det.feed({ visible: [verse(3, 10)] }, h.t);
  for (let i = 0; i < 8; i += 1) h.readStep(verse(3, 10));
  assert.equal(h.det.getStatus().state, "READING");
  const session = h.det.getSession();
  assert.equal(session.id, "resume-session-1", "reanuda el mismo id");
  assert.ok(session.wordsExposed >= 20, "conserva lo acumulado");
  const closedNow = h.det.endSession(h.t);
  assert.equal(closedNow.id, "resume-session-1");
  await saveSession(closedNow);
  assert.equal(listSessions().filter((s) => s.id === "resume-session-1").length, 1);
  assert.equal(getOpenSession(), undefined);
});

test("WPM: palabras repetidas no cuentan y la ventana móvil caduca a los 30 s", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  const v = verse(1, 10);
  h.det.feed({ visible: [v] }, h.t);
  for (let i = 0; i < 6; i += 1) h.readStep(v);
  const snap1 = h.det.getSnapshot(h.t);
  assert.equal(snap1.session.wordsExposed, 10);
  assert.equal(snap1.session.versesExposed, 1);
  // Salir y volver al mismo versículo: no se recuentan sus palabras.
  h.det.feed({ visible: [] }, h.t);
  for (let i = 0; i < 3; i += 1) h.readStep(null);
  for (let i = 0; i < 6; i += 1) h.readStep(v);
  const snap2 = h.det.getSnapshot(h.t);
  assert.equal(snap2.session.wordsExposed, 10, "sin doble conteo");
  assert.equal(snap2.session.versesExposed, 1);
  // La ventana móvil de 30 s descarta las palabras antiguas.
  for (let i = 0; i < 35; i += 1) h.readStep(v);
  const snap3 = h.det.getSnapshot(h.t);
  assert.equal(snap3.wordsInWindow, 0);
  assert.equal(snap3.windowWpm, null);
  assert.equal(snap3.state, "READING", "sigue READING por exposición sostenida");
});

test("WPM: ventanas fuera de [80, 500] se descartan como indicador, sin descartar la lectura", () => {
  const high = makeDetector(START);
  high.openChapter(1);
  high.det.onInteraction(high.t);
  high.det.feed({ visible: [verse(1, 100)] }, high.t);
  high.readStep(verse(1, 100));
  const highSnap = high.readStep(verse(1, 100));
  assert.equal(highSnap.state, "IDLE");
  high.readStep(verse(1, 100));
  const highAfter = high.det.getSnapshot(high.t);
  assert.equal(highAfter.state, "READING", "la exposición sostenida mantiene READING");
  assert.equal(highAfter.session.wpmSamples, 0, "WPM > 500 no se usa como muestra");
  assert.equal(highAfter.session.wpmAvg, null);
  assert.ok(highAfter.windowWpm > 500);
  assert.equal(highAfter.plausibleWpm, null);

  const low = makeDetector(START);
  low.openChapter(1);
  low.det.onInteraction(low.t);
  low.det.feed({ visible: [verse(1, 1)] }, low.t);
  for (let i = 0; i < 6; i += 1) low.readStep(verse(1, 1));
  const lowAfter = low.det.getSnapshot(low.t);
  assert.equal(lowAfter.state, "READING");
  assert.equal(lowAfter.session.wpmSamples, 0);
  assert.ok(lowAfter.windowWpm < 80);
  assert.equal(lowAfter.plausibleWpm, null);
});

test("histéresis: entrada sostenida en READING, pausas breves toleradas y salida tras inactivityMs", () => {
  const h = makeDetector(START);
  h.openChapter(1);
  h.det.onInteraction(h.t);
  const v = verse(1, 10);
  h.det.feed({ visible: [v] }, h.t);
  h.t += 1000;
  let snap = h.det.tick(h.t);
  assert.equal(snap.state, "IDLE", "primer tick: aún sin exposición mínima");
  h.t += 1000;
  snap = h.det.tick(h.t);
  assert.equal(snap.state, "IDLE", "expuesto pero sin histéresis completa");
  h.t += 1000;
  snap = h.det.tick(h.t);
  assert.equal(snap.state, "READING", "actividad sostenida 2 s");
  // Pausa breve de 30 s sin versículos visibles: sigue READING.
  h.det.feed({ visible: [] }, h.t);
  for (let i = 0; i < 30; i += 1) {
    h.t += 1000;
    snap = h.det.tick(h.t);
  }
  assert.equal(snap.state, "READING", "tolera pausa breve");
  // Reanuda exposición: reinicia el contador de inactividad.
  h.det.feed({ visible: [v] }, h.t);
  h.t += 1000;
  snap = h.det.tick(h.t);
  assert.equal(snap.state, "READING");
  // Pausa prolongada: 44 s sigue READING; a los 45 s pasa a IDLE.
  h.det.feed({ visible: [] }, h.t);
  for (let i = 0; i < 44; i += 1) {
    h.t += 1000;
    snap = h.det.tick(h.t);
  }
  assert.equal(snap.state, "READING", "44 s aún dentro del umbral");
  h.t += 1000;
  snap = h.det.tick(h.t);
  assert.equal(snap.state, "IDLE", "45 s sin actividad ni exposición");
});

test("agregados diarios: sesión que cruza medianoche reparte ms por día local", () => {
  const startedAt = localTime(2026, 12, 30, 23, 50, 0);
  const endedAt = startedAt + 30 * 60 * 1000; // 00:20 del día siguiente
  const session = {
    id: "midnight-1",
    startedAt,
    endedAt,
    updatedAt: endedAt,
    heartbeatAt: endedAt,
    open: false,
    interrupted: false,
    readingMs: 30 * 60 * 1000,
    studyMs: 10 * 60 * 1000,
    wordsExposed: 300,
    versesExposed: 30,
    chapters: ["01:1", "01:2"],
    books: ["01"],
    wpmAvg: 200,
    wpmSamples: 10,
  };
  const stats = aggregateDailyStats([session]);
  assert.equal(stats.length, 2);
  const d1 = stats.find((s) => s.date === "2026-12-30");
  const d2 = stats.find((s) => s.date === "2026-12-31");
  assert.ok(d1 && d2);
  assert.equal(d1.readingMs, 10 * 60 * 1000, "10 min antes de medianoche");
  assert.equal(d2.readingMs, 20 * 60 * 1000, "20 min después de medianoche");
  assert.equal(d1.studyMs, Math.round((10 * 60 * 1000) / 3));
  assert.equal(d2.studyMs, (10 * 60 * 1000) - d1.studyMs);
  assert.equal(d1.readingMs + d2.readingMs, session.readingMs);
  assert.equal(d1.studyMs + d2.studyMs, session.studyMs);
  assert.equal(d1.wordsExposed + d2.wordsExposed, session.wordsExposed);
  assert.equal(d1.versesExposed + d2.versesExposed, session.versesExposed);
  assert.equal(d1.sessions + d2.sessions, 1, "la sesión se cuenta en su día de inicio");
  assert.deepEqual(d1.chapters.slice().sort(), ["01:1", "01:2"]);
  assert.deepEqual(d2.books, ["01"]);
  assert.equal(d1.wpmSamples + d2.wpmSamples, 10);
  assert.equal(d1.wpmSum + d2.wpmSum, 2000);
  // Idempotente: recalcular no duplica.
  const again = aggregateDailyStats([session, session]);
  assert.deepEqual(again, stats);
});

test("store: persistencia, rebuild idempotente y daily stats reconstruibles", async () => {
  await ensureReadingSessionsLoaded();
  const startedAt = localTime(2030, 5, 10, 23, 55, 0);
  const endedAt = startedAt + 10 * 60 * 1000;
  const session = {
    id: "store-midnight-1",
    startedAt,
    endedAt,
    updatedAt: endedAt,
    heartbeatAt: endedAt,
    open: false,
    interrupted: false,
    readingMs: 600000,
    studyMs: 120000,
    wordsExposed: 80,
    versesExposed: 8,
    chapters: ["01:1"],
    books: ["01"],
    wpmAvg: 160,
    wpmSamples: 4,
  };
  await saveSession(session);
  const stats1 = await rebuildDailyStats();
  const stats2 = await rebuildDailyStats();
  const day1a = stats1.find((s) => s.date === "2030-05-10");
  const day2a = stats1.find((s) => s.date === "2030-05-11");
  const day1b = stats2.find((s) => s.date === "2030-05-10");
  const day2b = stats2.find((s) => s.date === "2030-05-11");
  assert.ok(day1a && day2a && day1b && day2b);
  assert.deepEqual(day1a, day1b);
  assert.deepEqual(day2a, day2b);
  assert.equal(day1a.readingMs, 300000, "5 min del día 10");
  assert.equal(day2a.readingMs, 300000, "5 min del día 11");
  assert.equal(day1a.readingMs + day2a.readingMs, 600000);
  assert.equal(day1a.studyMs + day2a.studyMs, 120000);
  assert.equal(getDailyStats("2030-05-10")?.readingMs, 300000);
  assert.equal(listDailyStats().filter((d) => d.date === "2030-05-10").length, 1);
  // Persistencia tras recargar la caché desde el almacén (respaldo localStorage).
  await reloadReadingSessions();
  const reloaded = getSession("store-midnight-1");
  assert.ok(reloaded);
  assert.equal(reloaded.readingMs, 600000);
  assert.deepEqual(reloaded.chapters, ["01:1"]);
  assert.equal(getDailyStats("2030-05-11")?.readingMs, 300000);
  // closeSession cierra y reconstruye agregados.
  await saveSession({ ...session, id: "store-open-1", startedAt: localTime(2030, 5, 12, 9, 0, 0), endedAt: null, open: true, heartbeatAt: localTime(2030, 5, 12, 9, 5, 0), updatedAt: localTime(2030, 5, 12, 9, 5, 0) });
  assert.ok(getOpenSession());
  const closed = await closeSession("store-open-1", localTime(2030, 5, 12, 9, 6, 0));
  assert.equal(closed?.open, false);
  assert.equal(closed?.endedAt, localTime(2030, 5, 12, 9, 6, 0));
  assert.equal(getOpenSession(), undefined);
});

test("cableado estático: bridge con IntersectionObserver/visibilidad/acciones y eventos del contrato", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const bridge = readFileSync(path.join(root, "src/features/reading/detectorBridge.ts"), "utf8");
  const reading = readFileSync(path.join(root, "src/features/reading/index.ts"), "utf8");
  const idb = readFileSync(path.join(root, "src/core/cache/idb.ts"), "utf8");
  const detector = readFileSync(path.join(root, "src/core/readingDetector.ts"), "utf8");
  const store = readFileSync(path.join(root, "src/core/readingSessionStore.ts"), "utf8");
  for (const token of [
    "IntersectionObserver",
    "visibilitychange",
    "pagehide",
    "focus",
    "blur",
    "scroll",
    "chapter:loaded",
    "view:changed",
    "verse:selected",
    "reading:detector-state",
    "reading:session-updated",
    "reading:detectorStatus",
    "reading:endSession",
    "recoverInterruptedSessions",
    "#bottom-sheet",
    ".verse.selected",
    "immersive-layer",
  ]) {
    assert.ok(bridge.includes(token), `detectorBridge debe usar/emitir ${token}`);
  }
  assert.match(bridge, /emit\("reading:detector-state",\s*\{\s*state:\s*snap\.state,\s*since:\s*snap\.since\s*\}\)/);
  assert.match(bridge, /emit\("reading:session-updated",\s*\{\s*sessionId:\s*session\.id,\s*open:\s*(true|false)\s*\}\)/);
  assert.match(reading, /registerDetectorBridge\(\)/);
  assert.match(idb, /STORE_READING_SESSIONS = "reading_sessions"/);
  assert.match(idb, /STORE_READING_DAILY_STATS = "reading_daily_stats"/);
  assert.match(idb, /createIndex\("byStart",\s*"startedAt"/);
  assert.match(idb, /DB_VERSION = 6/);
  assert.match(detector, /export const DEFAULT_DETECTOR_CONFIG/);
  assert.match(detector, /export function configureReadingDetector/);
  assert.match(detector, /export function getDetectorConfig/);
  assert.match(store, /export function recoverInterruptedSessions/);
  assert.match(store, /export function rebuildDailyStats/);
});
