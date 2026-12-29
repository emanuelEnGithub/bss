// Pruebas del modo Lectura inmersiva: navegación con límites del canon,
// toques/swipe, zoom persistente y sesión (salida conserva la posición).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ImmersiveSession,
  IMMERSIVE_FONT_DEFAULT,
  IMMERSIVE_FONT_KEY,
  IMMERSIVE_FONT_MAX,
  IMMERSIVE_FONT_MIN,
  IMMERSIVE_FONT_STEP,
  boundaryMessage,
  clampImmersiveFont,
  loadImmersiveFont,
  parseImmersiveFont,
  pinchFontSize,
  saveImmersiveFont,
  stepChapter,
  stepFontSize,
  swipeDirection,
  tapZone,
} from "../src/features/reading/immersiveCore.ts";

const root = process.cwd();
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const books = JSON.parse(read("public/data/rv1909/spa/index.json"));

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

test("inmersivo: navegación respeta límites del canon (Génesis 1 y Apocalipsis 22)", () => {
  assert.equal(books.length, 66);
  assert.equal(stepChapter(books, "01", 1, -1), null, "Génesis 1 no tiene anterior");
  assert.deepEqual(stepChapter(books, "01", 1, 1), { file: "01", chapter: 2 });
  assert.deepEqual(stepChapter(books, "01", 50, 1), { file: "02", chapter: 1 }, "fin de libro salta al siguiente");
  assert.deepEqual(stepChapter(books, "02", 1, -1), { file: "01", chapter: 50 }, "inicio de libro salta al anterior");
  assert.deepEqual(stepChapter(books, "65", 1, 1), { file: "66", chapter: 1 });
  assert.deepEqual(stepChapter(books, "66", 1, -1), { file: "65", chapter: 1 });
  assert.deepEqual(stepChapter(books, "66", 21, 1), { file: "66", chapter: 22 });
  assert.deepEqual(stepChapter(books, "66", 22, -1), { file: "66", chapter: 21 });
  assert.equal(stepChapter(books, "66", 22, 1), null, "Apocalipsis 22 no tiene siguiente");
  assert.equal(stepChapter(books, "99", 1, 1), null);
  assert.equal(stepChapter(books, "01", 999, 1), null);

  assert.equal(boundaryMessage(books, "01", 1, -1), "Ya estás en Génesis 1");
  assert.equal(boundaryMessage(books, "66", 22, 1), "Ya estás en Apocalipsis 22");
  assert.equal(boundaryMessage(books, "99", 1, -1), "No hay capítulo anterior");
});

test("inmersivo: sesión en los límites no cambia de capítulo y salir sin navegar conserva la posición", () => {
  deepFreeze(books);
  const entry = deepFreeze({ file: "01", chapter: 1 });
  const session = new ImmersiveSession(books, entry);

  assert.deepEqual(session.current, { file: "01", chapter: 1 });
  assert.equal(session.navigated, false);
  assert.deepEqual(session.step(-1), { kind: "edge", target: null, edge: "start" });
  assert.deepEqual(session.current, { file: "01", chapter: 1 }, "en Génesis 1 no retrocede");
  assert.equal(session.navigated, false);

  assert.equal(session.toggleUi(), true);
  assert.equal(session.toggleUi(), false);
  session.showUi();
  assert.equal(session.uiVisible, true);
  session.hideUi();
  assert.equal(session.uiVisible, false);

  const exit = session.exit();
  assert.deepEqual(exit, {
    chapter: { file: "01", chapter: 1 },
    navigated: false,
    preserveReadingPosition: true,
  });

  const atEnd = new ImmersiveSession(books, { file: "66", chapter: 22 });
  assert.deepEqual(atEnd.step(1), { kind: "edge", target: null, edge: "end" });
  assert.deepEqual(atEnd.current, { file: "66", chapter: 22 }, "en Apocalipsis 22 no avanza");
  assert.equal(atEnd.exit().preserveReadingPosition, true);
});

test("inmersivo: navegar actualiza capítulo/libro y la salida refleja el destino", () => {
  deepFreeze(books);
  const session = new ImmersiveSession(books, { file: "01", chapter: 1 });

  const next = session.step(1);
  assert.equal(next.kind, "navigate");
  assert.deepEqual(next.target, { file: "01", chapter: 2 });
  assert.deepEqual(session.current, { file: "01", chapter: 2 });
  assert.equal(session.navigated, true);
  assert.deepEqual(session.exit(), {
    chapter: { file: "01", chapter: 2 },
    navigated: true,
    preserveReadingPosition: false,
  });

  const back = session.step(-1);
  assert.equal(back.kind, "navigate");
  assert.deepEqual(back.target, { file: "01", chapter: 1 });
  assert.deepEqual(session.exit().chapter, { file: "01", chapter: 1 });
  assert.equal(session.exit().navigated, true, "hubo navegación: Lectura ya se recargó");

  const endOfBook = new ImmersiveSession(books, { file: "01", chapter: 50 });
  const jump = endOfBook.step(1);
  assert.equal(jump.kind, "navigate");
  assert.deepEqual(jump.target, { file: "02", chapter: 1 });
  assert.deepEqual(endOfBook.exit().chapter, { file: "02", chapter: 1 });
});

test("inmersivo: toque en bordes/centro y swipe horizontal", () => {
  assert.equal(tapZone(20, 390), "prev");
  assert.equal(tapZone(195, 390), "center");
  assert.equal(tapZone(370, 390), "next");
  assert.equal(tapZone(116, 390), "prev");
  assert.equal(tapZone(117, 390), "center");
  assert.equal(tapZone(273, 390), "center");
  assert.equal(tapZone(274, 390), "next");
  assert.equal(tapZone(20, 320), "prev");
  assert.equal(tapZone(160, 320), "center");
  assert.equal(tapZone(300, 320), "next");
  assert.equal(tapZone(10, 0), "center");

  assert.equal(swipeDirection(-80, 10), 1, "swipe a la izquierda: siguiente");
  assert.equal(swipeDirection(80, 10), -1, "swipe a la derecha: anterior");
  assert.equal(swipeDirection(-60, 0), 1);
  assert.equal(swipeDirection(60, 0), -1);
  assert.equal(swipeDirection(-59, 0), 0, "recorrido mínimo");
  assert.equal(swipeDirection(-80, 60), 0, "diagonal sin predominio horizontal");
  assert.equal(swipeDirection(-90, 50), 1);
  assert.equal(swipeDirection(-90, 85), 0, "desplazamiento vertical excesivo");
  assert.equal(swipeDirection(5, 5), 0, "toque sin swipe");
});

test("inmersivo: zoom con límites, pinch y persistencia local separada", () => {
  assert.equal(IMMERSIVE_FONT_MIN, 16);
  assert.equal(IMMERSIVE_FONT_MAX, 40);
  assert.equal(IMMERSIVE_FONT_DEFAULT, 20);
  assert.equal(IMMERSIVE_FONT_STEP, 2);
  assert.notEqual(IMMERSIVE_FONT_KEY, "study-suite-fontsize");

  assert.equal(clampImmersiveFont(10), IMMERSIVE_FONT_MIN);
  assert.equal(clampImmersiveFont(999), IMMERSIVE_FONT_MAX);
  assert.equal(clampImmersiveFont(Number.NaN), IMMERSIVE_FONT_DEFAULT);
  assert.equal(clampImmersiveFont(24.6), 25);

  assert.equal(parseImmersiveFont(null), IMMERSIVE_FONT_DEFAULT);
  assert.equal(parseImmersiveFont(""), IMMERSIVE_FONT_DEFAULT);
  assert.equal(parseImmersiveFont("abc"), IMMERSIVE_FONT_DEFAULT);
  assert.equal(parseImmersiveFont("28"), 28);
  assert.equal(parseImmersiveFont("100"), IMMERSIVE_FONT_MAX);
  assert.equal(parseImmersiveFont("5"), IMMERSIVE_FONT_MIN);

  assert.equal(stepFontSize(20, 2), 22);
  assert.equal(stepFontSize(IMMERSIVE_FONT_MAX, 2), IMMERSIVE_FONT_MAX);
  assert.equal(stepFontSize(IMMERSIVE_FONT_MIN, -2), IMMERSIVE_FONT_MIN);

  assert.equal(pinchFontSize(20, 100, 150), 30);
  assert.equal(pinchFontSize(20, 100, 50), IMMERSIVE_FONT_MIN);
  assert.equal(pinchFontSize(30, 100, 500), IMMERSIVE_FONT_MAX);
  assert.equal(pinchFontSize(20, 100, 0), 20);
  assert.equal(pinchFontSize(20, 0, 100), 20);

  const data = new Map();
  const storage = {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
  assert.equal(loadImmersiveFont(storage), IMMERSIVE_FONT_DEFAULT);
  assert.equal(saveImmersiveFont(30, storage), 30);
  assert.equal(data.get(IMMERSIVE_FONT_KEY), "30");
  assert.equal(loadImmersiveFont(storage), 30);
  assert.equal(saveImmersiveFont(999, storage), IMMERSIVE_FONT_MAX);
  assert.equal(loadImmersiveFont(storage), IMMERSIVE_FONT_MAX);

  const broken = {
    getItem() {
      throw new Error("sin almacenamiento");
    },
    setItem() {
      throw new Error("sin almacenamiento");
    },
  };
  assert.equal(loadImmersiveFont(broken), IMMERSIVE_FONT_DEFAULT);
  assert.equal(saveImmersiveFont(26, broken), 26);
  assert.equal(loadImmersiveFont(null), IMMERSIVE_FONT_DEFAULT);
  assert.equal(saveImmersiveFont(26, null), 26);
});

test("inmersivo: cableado (acción real, capa de historial, iconos M3 y sin tocar estado de Lectura)", () => {
  const reading = read("src/features/reading/index.ts");
  assert.ok(!reading.includes("openImmersivePlaceholder"));
  assert.ok(!reading.includes("Próximamente: lectura inmersiva"));
  assert.match(reading, /openImmersive\(\{\s*goToChapter\s*\}\)/);

  const dom = read("src/features/reading/immersive.ts");
  assert.match(dom, /pushLayer\("immersive"/);
  assert.match(dom, /registerLayerCloser\("immersive"/);
  assert.match(dom, /closeLayerFromUi\("immersive"\)/);
  assert.match(dom, /icon\(\s*"fullscreen_exit"\s*\)/);
  assert.match(dom, /icon\(\s*"add"\s*\)/);
  assert.match(dom, /icon\(\s*"remove"\s*\)/);
  assert.ok(
    !/state\.(selectedBookFile|selectedChapter|selectedSegmentId|currentView|currentVersionId)\s*=/.test(dom),
    "el inmersivo no escribe el estado normal de Lectura: navega con goToChapter"
  );
  assert.ok(!/reading-canvas/.test(dom), "el inmersivo no toca el scroll de Lectura normal");

  const css = read("src/features/reading/immersive.css");
  for (const sel of [".read-header", ".read-subbar", ".read-dock"]) {
    assert.ok(css.includes(sel), `oculta ${sel} en modo inmersivo`);
  }
  assert.match(css, /body\.immersive-active/);
});
