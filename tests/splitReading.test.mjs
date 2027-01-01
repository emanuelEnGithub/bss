// Pruebas del modelo de estado de Lectura dividida (sin DOM) y comprobaciones estáticas.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  clonePanelState,
  createBottomPanelState,
  createPanelState,
  createSplitState,
  pickAlternateVersionId,
  preservedPanelOnClose,
  swapPanelStates,
} from "../src/features/reading/panelState.ts";

const root = process.cwd();
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

function samplePanel(overrides = {}) {
  return createPanelState({
    versionId: "rv1909",
    bookFile: "43",
    chapter: 1,
    selectedSegmentId: "43001001001",
    scrollTop: 240,
    loading: false,
    error: null,
    navPrev: { file: "42", chapter: 24 },
    navNext: { file: "43", chapter: 2 },
    loadSeq: 3,
    ...overrides,
  });
}

test("split: el intercambio mueve los dos estados completos entre paneles", () => {
  const top = samplePanel({ versionId: "rv1909", bookFile: "43", chapter: 1, selectedSegmentId: "43001001001", scrollTop: 240 });
  const bottom = samplePanel({
    versionId: "bes",
    bookFile: "45",
    chapter: 8,
    selectedSegmentId: "bes-45-8-1",
    scrollTop: 515,
    navPrev: { file: "45", chapter: 7 },
    navNext: { file: "45", chapter: 9 },
    loadSeq: 9,
  });
  const seqTopBefore = top.loadSeq;
  const seqBottomBefore = bottom.loadSeq;
  const split = { active: true, activePanel: "top", panels: { top, bottom } };
  const swapped = swapPanelStates(split);
  assert.equal(swapped.panels.top.versionId, "bes");
  assert.equal(swapped.panels.top.bookFile, "45");
  assert.equal(swapped.panels.top.chapter, 8);
  assert.equal(swapped.panels.top.selectedSegmentId, "bes-45-8-1");
  assert.equal(swapped.panels.top.scrollTop, 515);
  assert.deepEqual(swapped.panels.top.navPrev, { file: "45", chapter: 7 });
  assert.deepEqual(swapped.panels.top.navNext, { file: "45", chapter: 9 });
  assert.equal(swapped.panels.bottom.versionId, "rv1909");
  assert.equal(swapped.panels.bottom.bookFile, "43");
  assert.equal(swapped.panels.bottom.chapter, 1);
  assert.equal(swapped.panels.bottom.selectedSegmentId, "43001001001");
  assert.equal(swapped.panels.bottom.scrollTop, 240);
  assert.deepEqual(swapped.panels.bottom.navPrev, { file: "42", chapter: 24 });
  assert.equal(swapped.active, true);
  assert.equal(swapped.activePanel, "top", "el panel activo es el mismo slot físico");
  assert.ok(swapped.panels.top.loadSeq > seqBottomBefore, "se invalidan las cargas en curso");
  assert.ok(swapped.panels.bottom.loadSeq > seqTopBefore, "se invalidan las cargas en curso");
});

test("split: cerrar conserva íntegramente el estado del panel activo (superior o inferior)", () => {
  const top = samplePanel({ versionId: "rv1909", bookFile: "43", chapter: 1, scrollTop: 111 });
  const bottom = samplePanel({
    versionId: "bes",
    bookFile: "45",
    chapter: 8,
    scrollTop: 777,
    selectedSegmentId: "bes-45-8-2",
    navPrev: { file: "45", chapter: 7 },
    navNext: { file: "45", chapter: 9 },
  });
  const withTop = { active: true, activePanel: "top", panels: { top, bottom } };
  const keptTop = preservedPanelOnClose(withTop);
  assert.equal(keptTop.versionId, "rv1909");
  assert.equal(keptTop.bookFile, "43");
  assert.equal(keptTop.chapter, 1);
  assert.equal(keptTop.scrollTop, 111);
  assert.equal(keptTop.selectedSegmentId, "43001001001");
  assert.notEqual(keptTop, top, "es una copia para el modo normal");

  const withBottom = { active: true, activePanel: "bottom", panels: { top, bottom } };
  const keptBottom = preservedPanelOnClose(withBottom);
  assert.equal(keptBottom.versionId, "bes");
  assert.equal(keptBottom.bookFile, "45");
  assert.equal(keptBottom.chapter, 8);
  assert.equal(keptBottom.scrollTop, 777);
  assert.equal(keptBottom.selectedSegmentId, "bes-45-8-2");
  assert.deepEqual(keptBottom.navPrev, { file: "45", chapter: 7 });
});

test("split: el panel inferior arranca con otra versión y el mismo pasaje del superior", () => {
  const top = samplePanel({ versionId: "rv1909", bookFile: "43", chapter: 1 });
  const alt = pickAlternateVersionId(top.versionId, ["oso1569", "rv1865", "rv1909", "vbl", "bes", "blm"]);
  assert.equal(alt, "bes");
  assert.equal(pickAlternateVersionId("bes", ["rv1909", "bes", "vbl"]), "vbl");
  assert.equal(pickAlternateVersionId("rv1909", ["rv1909"]), "rv1909");
  const bottom = createBottomPanelState(top, { versionId: alt, target: { file: top.bookFile, chapter: top.chapter } });
  assert.equal(bottom.versionId, "bes");
  assert.equal(bottom.bookFile, "43");
  assert.equal(bottom.chapter, 1);
  assert.equal(bottom.selectedSegmentId, null);
  assert.equal(bottom.scrollTop, 0);
  assert.equal(bottom.loading, true);
  assert.equal(bottom.navPrev, null);
  assert.equal(bottom.navNext, null);
  const fallback = createBottomPanelState(top);
  assert.equal(fallback.versionId, "rv1909");
  assert.equal(fallback.bookFile, "43");
  assert.equal(fallback.chapter, 1);
});

test("split: estados independientes y clonación sin referencias compartidas", () => {
  const split = createSplitState({ versionId: "rv1909", bookFile: "01", chapter: 1 });
  assert.equal(split.active, false);
  assert.equal(split.activePanel, "top");
  assert.notEqual(split.panels.top, split.panels.bottom);
  split.panels.bottom.versionId = "bes";
  split.panels.bottom.scrollTop = 400;
  assert.equal(split.panels.top.versionId, "rv1909");
  assert.equal(split.panels.top.scrollTop, 0);
  const copy = clonePanelState(split.panels.bottom);
  copy.navPrev = { file: "01", chapter: 1 };
  assert.equal(split.panels.bottom.navPrev, null);
});

test("lectura dividida: arquitectura y recursos locales", () => {
  const html = read("index.html");
  assert.match(html, /data-read-tool="lectura-dividida"/);
  assert.match(html, /class="reading-sheet verses-container"/);
  const reading = read("src/features/reading/index.ts");
  assert.match(reading, /openSplitShell/);
  assert.match(reading, /swapPanelStates/);
  assert.match(reading, /preservedPanelOnClose/);
  assert.match(reading, /lectura-dividida/);
  assert.match(reading, /data-read-tool="lectura-dividida"/);
  const split = read("src/features/reading/split.ts");
  assert.match(split, /aria-label="Intercambiar paneles"/);
  assert.match(split, /aria-label="Cerrar lectura dividida"/);
  assert.ok(!split.includes("<span>Intercambiar paneles</span>"), "el menú divisorio no muestra título visible para intercambiar");
  assert.ok(!split.includes("<span>Cerrar lectura dividida</span>"), "el menú divisorio no muestra título visible para cerrar");
  assert.match(split, /split-divider-btn/);
  assert.match(split, /WIDE_LAYOUT_QUERY = "\(min-width: 600px\) and \(min-height: 480px\)"/);
  const css = read("src/styles/app.css");
  for (const sel of [".split-reading", ".reading-panel", ".split-divider", ".split-divider-menu", ".reading-panel[data-active=\"true\"]"]) {
    assert.ok(css.includes(sel), `falta ${sel} en app.css`);
  }
  assert.match(css, /@media \(min-width: 600px\) and \(min-height: 480px\)[\s\S]*?\.split-reading\s*\{[\s\S]*?flex-direction:\s*row;/, "en pantallas anchas la división es en columnas");
  const picker = read("src/features/reading/picker.ts");
  assert.match(picker, /initial\?: PickerInitial/);
});
