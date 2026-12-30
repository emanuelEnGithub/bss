// Regresión de la auditoría del detector: lectura normal/inmersiva = READING y
// studyMs no se infla; solo las herramientas de estudio activas son STUDYING.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const {
  createReadingDetector,
  isStudyToolActive,
} = await import("../src/core/readingDetector.ts");

function verse(n, words = 10, chapter = 1, bookFile = "01") {
  return { id: `${bookFile}-${chapter}-${n}`, bookFile, chapter, verse: n, words, ratio: 1 };
}

function makeDetector(start = 1_800_000_000_000) {
  let t = start;
  const det = createReadingDetector({
    now: () => t,
    config: { tickMs: 1000, minExposureMs: 1500, hysteresisMs: 2000, inactivityMs: 45000 },
    idFactory: (at) => `audit-${at}`,
  });
  det.onView("lectura", t);
  det.onChapterChanged({ bookFile: "01", chapter: 1 }, t);
  return {
    det,
    get t() {
      return t;
    },
    readVisible(v, ms = 1000) {
      t += ms;
      det.feed({ visible: [v] }, t);
      return det.tick(t);
    },
    scroll(delta, ms = 500) {
      t += ms;
      det.onScroll(delta, t);
      return det.tick(t);
    },
    advance(ms) {
      t += ms;
      return det.tick(t);
    },
  };
}

test("auditoría: selección de versículo y lectura inmersiva no son herramientas de estudio", () => {
  assert.equal(isStudyToolActive({ sheetOpen: false, textSelection: false, selecting: false }), false);
  assert.equal(isStudyToolActive({ sheetOpen: true, textSelection: false, selecting: false }), true);
  assert.equal(isStudyToolActive({ sheetOpen: false, textSelection: true, selecting: false }), true);
  assert.equal(isStudyToolActive({ sheetOpen: false, textSelection: false, selecting: true }), true);
});

test("auditoría: el puente no clasifica como estudio .verse.selected/.verse-actions ni la capa inmersiva", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const bridge = readFileSync(path.join(root, "src/features/reading/detectorBridge.ts"), "utf8");
  const start = bridge.indexOf("function computeStudyActive()");
  assert.ok(start >= 0, "existe computeStudyActive");
  const end = bridge.indexOf("function updateStudyFlags", start);
  const body = bridge.slice(start, end);
  assert.ok(!body.includes(".verse.selected"), "el versículo seleccionado no es estudio");
  assert.ok(!body.includes(".verse-actions"), "la barra de acciones del versículo no es estudio");
  assert.ok(!body.includes("immersive"), "la lectura inmersiva no es estudio");
  assert.match(body, /\.sel/);
  assert.match(body, /hl-selecting/);
  assert.match(body, /bottom-sheet/);
  assert.match(bridge, /imm-scroll/, "el puente escucha el scroll de la lectura inmersiva");
});

test("auditoría: lectura normal progresiva = READING, studyMs permanece en 0", () => {
  const h = makeDetector();
  h.scroll(120);
  for (let n = 1; n <= 20; n += 1) {
    const v = verse(n, 12);
    h.readVisible(v);
    if (n % 2 === 0) h.scroll(100, 500);
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.ok(snap.session, "sesión activa");
  assert.equal(snap.session.studyMs, 0, "estudiando permanece en 0 al leer");
  assert.ok(snap.session.readingMs > 10000, `readingMs: ${snap.session.readingMs}`);
  assert.ok(snap.session.wordsExposed > 0);
});

test("auditoría: lectura en modo inmersivo (sin herramientas) sigue READING y acumula readingMs", () => {
  const h = makeDetector();
  h.scroll(100);
  const v = verse(1, 15);
  for (let i = 0; i < 5; i += 1) h.readVisible(v);
  assert.equal(h.det.getStatus().state, "READING");
  const readingBefore = h.det.getSession().readingMs;
  // Abrir inmersiva y desplazarse dentro de #imm-scroll.
  for (let i = 0; i < 12; i += 1) {
    h.scroll(80, 500);
    h.readVisible(v, 500);
  }
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.equal(snap.session.studyMs, 0);
  assert.ok(snap.session.readingMs > readingBefore + 8000, `readingMs: ${snap.session.readingMs}`);
});

test("auditoría: abrir una herramienta (hoja) = STUDYING y suma studyMs sin inflar readingMs", () => {
  const h = makeDetector();
  h.scroll(100);
  for (let i = 0; i < 5; i += 1) h.readVisible(verse(1, 12));
  const before = h.det.getSession();
  assert.equal(h.det.getStatus().state, "READING");
  h.det.onStudyTool(true, h.t);
  assert.equal(h.det.getStatus().state, "STUDYING");
  for (let i = 0; i < 6; i += 1) h.advance(1000);
  let snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "STUDYING");
  assert.ok(snap.session.studyMs >= 5000, `studyMs: ${snap.session.studyMs}`);
  assert.equal(snap.session.readingMs, before.readingMs, "readingMs no sube durante estudio");
  // Cerrar herramienta y volver a leer.
  h.det.onStudyTool(false, h.t);
  h.scroll(100);
  for (let i = 0; i < 6; i += 1) h.readVisible(verse(2, 12));
  snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "READING");
  assert.ok(snap.session.readingMs > before.readingMs, "vuelve a sumar readingMs");
  assert.equal(snap.session.studyMs, 6000, "studyMs no crece tras cerrar la herramienta");
});

test("auditoría: vault y buscador son STUDYING y su tiempo no es lectura", () => {
  const h = makeDetector();
  h.det.onView("vault", h.t);
  assert.equal(h.det.getStatus().state, "STUDYING");
  for (let i = 0; i < 4; i += 1) h.advance(1000);
  const snap = h.det.getSnapshot(h.t);
  assert.equal(snap.state, "STUDYING");
  assert.ok(snap.session.studyMs >= 3000);
  assert.equal(snap.session.readingMs, 0);
});
