// Etapa 3: resaltado por rangos de caracteres, selección y render.
import test from "node:test";
import assert from "node:assert/strict";

import {
  HL_COLORS,
  applyHighlight,
  colorForRange,
  highlightsToRanges,
  isHlColor,
  normalizeRanges,
  rangesToHighlights,
  removeHighlight,
  renderHighlightHtml,
  subtractRange,
  toggleColor,
  wordRangeAt,
} from "../src/core/highlights.ts";

const shape = (ranges) => ranges.map((r) => ({ start: r.start, end: r.end, color: r.color }));

test("rangos: colores pastel del MAS incluyen cian y aceptan el lila heredado", () => {
  assert.deepEqual([...HL_COLORS], ["yellow", "green", "blue", "pink", "orange", "cyan"]);
  for (const color of HL_COLORS) assert.equal(isHlColor(color), true);
  assert.equal(isHlColor("purple"), true);
  assert.equal(isHlColor("nope"), false);
});

test("rangos: quitar 'armar' de 'armario' [0,7] verde deja 'io' [5,7] verde", () => {
  const text = "armario";
  const full = applyHighlight([], { start: 0, end: 7 }, "green", text.length, "g1");
  assert.deepEqual(shape(full), [{ start: 0, end: 7, color: "green" }]);

  const cut = removeHighlight(full, { start: 0, end: 5 }, text.length);
  assert.deepEqual(shape(cut), [{ start: 5, end: 7, color: "green" }]);
  assert.equal(text.slice(cut[0].start, cut[0].end), "io");

  // subtractRange es la misma resta de intervalos.
  assert.deepEqual(shape(subtractRange(full, { start: 0, end: 5 }, text.length)), [
    { start: 5, end: 7, color: "green" },
  ]);
});

test("rangos: quitar en medio divide el intervalo en dos con ids únicos", () => {
  const ranges = [{ id: "g", start: 0, end: 7, color: "green" }];
  const cut = removeHighlight(ranges, { start: 2, end: 4 }, 7);
  assert.deepEqual(shape(cut), [
    { start: 0, end: 2, color: "green" },
    { start: 4, end: 7, color: "green" },
  ]);
  assert.equal(cut.length, 2);
  assert.notEqual(cut[0].id, cut[1].id);
  assert.equal(cut[0].id, "g");
});

test("rangos: aplicar varios colores sustituye y parte el intervalo existente", () => {
  let ranges = applyHighlight([], { start: 0, end: 7 }, "green", 7, "g");
  ranges = applyHighlight(ranges, { start: 2, end: 4 }, "blue", 7, "b");
  assert.deepEqual(shape(ranges), [
    { start: 0, end: 2, color: "green" },
    { start: 2, end: 4, color: "blue" },
    { start: 4, end: 7, color: "green" },
  ]);
  assert.equal(ranges[1].id, "b");
  // Aplicar verde de nuevo sobre el azul central fusiona todo en un solo rango.
  const merged = applyHighlight(ranges, { start: 2, end: 4 }, "green", 7, "x");
  assert.deepEqual(shape(merged), [{ start: 0, end: 7, color: "green" }]);
  // Quitar el azul deja un hueco sin resaltar entre los dos tramos verdes.
  const withoutBlue = removeHighlight(ranges, { start: 2, end: 4 }, 7);
  assert.deepEqual(shape(withoutBlue), [
    { start: 0, end: 2, color: "green" },
    { start: 4, end: 7, color: "green" },
  ]);
});

test("rangos: fusiona intervalos contiguos y solapados del mismo color", () => {
  let ranges = applyHighlight([], { start: 0, end: 3 }, "yellow", 10, "a");
  ranges = applyHighlight(ranges, { start: 3, end: 5 }, "yellow", 10, "b");
  assert.deepEqual(shape(ranges), [{ start: 0, end: 5, color: "yellow" }]);
  assert.equal(ranges.length, 1);

  ranges = applyHighlight(ranges, { start: 3, end: 7 }, "yellow", 10, "c");
  assert.deepEqual(shape(ranges), [{ start: 0, end: 7, color: "yellow" }]);
  assert.equal(ranges.length, 1);
});

test("rangos: toggleColor aplica, quita si toda la selección tiene el color y sustituye otro", () => {
  let ranges = toggleColor([], { start: 0, end: 5 }, "green", 10, "g");
  assert.deepEqual(shape(ranges), [{ start: 0, end: 5, color: "green" }]);

  // Toda la selección ya es verde: se quita.
  assert.deepEqual(toggleColor(ranges, { start: 0, end: 5 }, "green", 10), []);

  // Parcialmente cubierta por el mismo color: se aplica y fusiona.
  ranges = applyHighlight([], { start: 0, end: 5 }, "green", 10, "g");
  const merged = toggleColor(ranges, { start: 3, end: 7 }, "green", 10, "g2");
  assert.deepEqual(shape(merged), [{ start: 0, end: 7, color: "green" }]);

  // Otro color: sustituye toda la selección.
  const blue = toggleColor(merged, { start: 0, end: 7 }, "blue", 10, "b");
  assert.deepEqual(shape(blue), [{ start: 0, end: 7, color: "blue" }]);

  // Quitar una subparte de la selección azul.
  const part = toggleColor(blue, { start: 2, end: 4 }, "blue", 10);
  assert.deepEqual(shape(part), [
    { start: 0, end: 2, color: "blue" },
    { start: 4, end: 7, color: "blue" },
  ]);
});

test("rangos: colorForRange detecta cobertura completa por un solo color", () => {
  const ranges = [
    { id: "a", start: 0, end: 5, color: "green" },
    { id: "b", start: 5, end: 7, color: "blue" },
  ];
  assert.equal(colorForRange(ranges, { start: 1, end: 4 }, 10), "green");
  assert.equal(colorForRange(ranges, { start: 0, end: 5 }, 10), "green");
  assert.equal(colorForRange(ranges, { start: 3, end: 7 }, 10), null);
  assert.equal(colorForRange(ranges, { start: 0, end: 7 }, 10), null);
  assert.equal(colorForRange(ranges, { start: 6, end: 9 }, 10), null);
  assert.equal(colorForRange([], { start: 0, end: 3 }, 10), null);
  assert.equal(colorForRange(ranges, { start: 4, end: 4 }, 10), null);
  // Intervalos contiguos del mismo color se normalizan y cuentan como cobertura.
  const same = [
    { id: "a", start: 0, end: 2, color: "pink" },
    { id: "b", start: 2, end: 5, color: "pink" },
  ];
  assert.equal(colorForRange(same, { start: 0, end: 5 }, 10), "pink");
});

test("rangos: normalizeRanges recorta, ordena, descarta inválidos y resuelve solapes", () => {
  assert.deepEqual(
    normalizeRanges(
      [
        { id: "b", start: 5, end: 30, color: "blue" },
        { id: "a", start: -3, end: 2, color: "yellow" },
        { id: "x", start: 0, end: 2, color: "nope" },
        { id: "y", start: 4, end: 4, color: "green" },
      ],
      10
    ).map((r) => ({ id: r.id, start: r.start, end: r.end, color: r.color })),
    [
      { id: "a", start: 0, end: 2, color: "yellow" },
      { id: "b", start: 5, end: 10, color: "blue" },
    ]
  );
  assert.deepEqual(shape(normalizeRanges("nope", 10)), []);
  // Solape entre colores distintos: gana el primero y el segundo se recorta.
  const overlap = normalizeRanges(
    [
      { id: "a", start: 0, end: 5, color: "green" },
      { id: "b", start: 3, end: 7, color: "blue" },
    ],
    10
  );
  assert.deepEqual(shape(overlap), [
    { start: 0, end: 5, color: "green" },
    { start: 5, end: 7, color: "blue" },
  ]);
});

test("rangos: migración del modelo antiguo (versículo completo + frases) a intervalos", () => {
  const len = 20;
  const marks = [
    { id: "v", scope: "verse", start: 0, end: len, color: "blue" },
    { id: "p", scope: "phrase", start: 7, end: 16, color: "green" },
  ];
  const ranges = highlightsToRanges(marks, len);
  assert.deepEqual(shape(ranges), [
    { start: 0, end: 7, color: "blue" },
    { start: 7, end: 16, color: "green" },
    { start: 16, end: 20, color: "blue" },
  ]);
  // Un versículo completo antiguo equivale a [0, length].
  assert.deepEqual(shape(highlightsToRanges([{ id: "v", scope: "verse", color: "yellow" }], 12)), [
    { start: 0, end: 12, color: "yellow" },
  ]);
  // Frases sueltas del modelo antiguo se conservan.
  assert.deepEqual(
    shape(highlightsToRanges([{ id: "p", scope: "phrase", start: 1, end: 4, color: "orange" }], 12)),
    [{ start: 1, end: 4, color: "orange" }]
  );
  // Ida y vuelta al modelo de frases.
  const legacy = rangesToHighlights(ranges);
  assert.equal(legacy.length, 3);
  assert.ok(legacy.every((h) => h.scope === "phrase"));
});

test("render: envuelve exactamente los rangos en span.hl.hl-{color} con offsets correctos", () => {
  const text = "En el principio creó Dios";
  const start = text.indexOf("principio");
  const end = start + "principio".length;
  const html = renderHighlightHtml(
    text,
    [
      { id: "a", start: 0, end: 2, color: "yellow" },
      { id: "b", start, end, color: "green" },
    ],
    null,
    text.length
  );
  assert.equal(
    html,
    '<span class="hl hl-yellow">En</span> el <span class="hl hl-green">principio</span> creó Dios'
  );
  assert.equal(renderHighlightHtml("armario", [{ id: "a", start: 0, end: 5, color: "green" }]), '<span class="hl hl-green">armar</span>io');
  assert.equal(renderHighlightHtml("<b>x</b>", []), "&lt;b&gt;x&lt;/b&gt;");
  assert.equal(
    renderHighlightHtml("armario", [{ id: "a", start: 0, end: 7, color: "cyan" }], { start: 0, end: 5 }, 7),
    '<span class="hl hl-cyan"><span class="sel">armar</span>io</span>'
  );
});

test("render: la selección se anida dentro de los resaltados y cubre también texto sin color", () => {
  const html = renderHighlightHtml(
    "abcdef",
    [
      { id: "a", start: 1, end: 3, color: "yellow" },
      { id: "b", start: 4, end: 6, color: "blue" },
    ],
    { start: 2, end: 5 },
    6
  );
  assert.equal(
    html,
    'a<span class="hl hl-yellow">b<span class="sel">c</span></span><span class="sel">d</span><span class="hl hl-blue"><span class="sel">e</span>f</span>'
  );
  const outside = renderHighlightHtml(
    "abcdef",
    [{ id: "a", start: 1, end: 3, color: "yellow" }],
    { start: 0, end: 1 },
    6
  );
  assert.equal(outside, '<span class="sel">a</span><span class="hl hl-yellow">bc</span>def');
});

test("palabras: wordRangeAt selecciona la palabra completa bajo el offset", () => {
  assert.deepEqual(wordRangeAt("armario", 3), { start: 0, end: 7 });
  assert.deepEqual(wordRangeAt("armario", 0), { start: 0, end: 7 });
  assert.deepEqual(wordRangeAt("armario", 7), { start: 0, end: 7 });
  assert.deepEqual(wordRangeAt("En el principio", 3), { start: 3, end: 5 });
  assert.deepEqual(wordRangeAt("En el principio", 2), { start: 0, end: 2 });
  assert.deepEqual(wordRangeAt("hola, mundo", 4), { start: 0, end: 4 });
  assert.deepEqual(wordRangeAt("hola, mundo", 5), { start: 6, end: 11 });
  assert.deepEqual(wordRangeAt("", 0), { start: 0, end: 0 });
});
