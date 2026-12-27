// Pruebas unitarias de la lógica pura de resaltados y acciones custom (sin DOM).
import test from "node:test";
import assert from "node:assert/strict";
import {
  HIGHLIGHT_COLORS,
  COLOR_LABELS,
  BUILTIN_ACTIONS,
  DEFAULT_CITATION_TEMPLATE,
  defaultSettings,
  normalizeSettings,
  isValidColor,
  normalizeColor,
  computePhraseOffsets,
  escapeText,
  renderPhraseMarkup,
  renderTemplate,
  toggleVerseHighlight,
  removeVerseHighlight,
  findVerseHighlight,
  togglePhraseHighlight,
  filterHighlights,
  sortHighlights,
  validateActionDraft,
} from "../src/features/highlights/logic.ts";

const NOW = "2026-12-27T10:00:00.000Z";
const LATER = "2026-12-27T11:00:00.000Z";

const baseVerse = {
  versionId: "rv1909",
  bookFile: "01",
  chapter: 1,
  verse: 1,
  segmentId: "10001001001",
  color: "yellow",
  text: "En el principio creó Dios los cielos y la tierra.",
  ref: "Génesis 1:1",
};

test("resaltados: paleta de 6 colores y validación", () => {
  assert.deepEqual([...HIGHLIGHT_COLORS], ["yellow", "green", "blue", "pink", "purple", "orange"]);
  assert.equal(HIGHLIGHT_COLORS.length, 6);
  for (const c of HIGHLIGHT_COLORS) {
    assert.equal(isValidColor(c), true);
    assert.equal(typeof COLOR_LABELS[c], "string");
  }
  assert.equal(isValidColor("red"), false);
  assert.equal(isValidColor("#fff"), false);
  assert.equal(isValidColor(null), false);
  assert.equal(normalizeColor("morado"), "yellow");
  assert.equal(normalizeColor("blue", "green"), "blue");
  assert.equal(normalizeColor("nope", "green"), "green");
});

test("frase: cálculo de offsets relativos al texto plano del versículo", () => {
  const text = "En el principio creó Dios los cielos y la tierra.";
  const before = "En el principio ";
  const selected = "creó Dios";
  const offsets = computePhraseOffsets(text, before, selected);
  assert.ok(offsets);
  assert.equal(offsets.start, before.length);
  assert.equal(offsets.end, before.length + selected.length);
  assert.equal(text.slice(offsets.start, offsets.end), selected);
  assert.equal(offsets.text, selected);

  // Demasiado corta (1 carácter), vacía o solo espacios.
  assert.equal(computePhraseOffsets(text, "En ", "e"), null);
  assert.equal(computePhraseOffsets(text, "En ", "  "), null);
  // No coincide con el texto del versículo.
  assert.equal(computePhraseOffsets(text, "En el principio ", "creo Dios"), null);
  // Fuera de rango.
  assert.equal(computePhraseOffsets(text, text, "x"), null);
  // Inicio en 0.
  const atStart = computePhraseOffsets(text, "", "En el");
  assert.deepEqual(atStart, { start: 0, end: 5, text: "En el" });
});

test("frase: render de <mark> escapa HTML, respeta offsets y evita solapes", () => {
  const plain = "A <b>Dios</b> creó & sostuvo.";
  const start = plain.indexOf("Dios");
  const end = start + 4;
  const html = renderPhraseMarkup(plain, [{ id: "h1", start, end, color: "green" }]);
  assert.equal(html, 'A &lt;b&gt;<mark class="hl-mark hl-c-green" data-hl-id="h1">Dios</mark>&lt;/b&gt; creó &amp; sostuvo.');
  // El texto plano sin etiquetas se conserva igual.
  assert.equal(html.replace(/<[^>]+>/g, ""), escapeText(plain));

  // Sin frases: solo texto escapado.
  assert.equal(renderPhraseMarkup("hola <mundo>", []), "hola &lt;mundo&gt;");

  // Solape: prevalece el primero; el segundo se recorta.
  const overlapping = renderPhraseMarkup("abcdefghij", [
    { id: "a", start: 2, end: 6, color: "blue" },
    { id: "b", start: 4, end: 9, color: "pink" },
  ]);
  assert.equal(overlapping.match(/<mark/g).length, 1);
  assert.match(overlapping, />cdef</);
  assert.match(overlapping, />ghij$/);

  // Color inválido o rangos inválidos se ignoran.
  const invalid = renderPhraseMarkup("abcd", [
    { id: "x", start: 0, end: 2, color: "red" },
    { id: "y", start: 3, end: 1, color: "blue" },
    { id: "z", start: 2, end: 99, color: "yellow" },
  ]);
  assert.equal(invalid, "abcd");
  assert.ok(!invalid.includes("<mark"));
});

test("plantilla de acción: placeholders {text}, {ref}, {version}, {book}, {chapter}, {verse}", () => {
  const data = {
    text: "En el principio creó Dios los cielos y la tierra.",
    ref: "Génesis 1:1",
    version: "RV1909",
    book: "Génesis",
    chapter: 1,
    verse: 1,
  };
  assert.equal(
    renderTemplate("{text} ({ref})", data),
    "En el principio creó Dios los cielos y la tierra. (Génesis 1:1)"
  );
  assert.equal(
    renderTemplate("{book} {chapter}:{verse} — {text} [{version}]", data),
    "Génesis 1:1 — En el principio creó Dios los cielos y la tierra. [RV1909]"
  );
  assert.equal(renderTemplate("{ref} {ref}", data), "Génesis 1:1 Génesis 1:1");
  assert.equal(renderTemplate("sin marcadores", data), "sin marcadores");
  assert.equal(renderTemplate("{desconocido} {text}", data), "{desconocido} En el principio creó Dios los cielos y la tierra.");
  assert.match(DEFAULT_CITATION_TEMPLATE, /\{text\}/);
  assert.match(DEFAULT_CITATION_TEMPLATE, /\{ref\}/);
  assert.match(DEFAULT_CITATION_TEMPLATE, /\{version\}/);
});

test("versículo: añadir, cambiar color, quitar con el mismo color y aislar por versión", () => {
  const added = toggleVerseHighlight([], baseVerse, NOW, "hl-1");
  assert.equal(added.action, "added");
  assert.equal(added.list.length, 1);
  assert.equal(added.highlight.scope, "verse");
  assert.equal(added.highlight.color, "yellow");
  assert.equal(added.highlight.createdAt, NOW);
  assert.equal(added.highlight.updatedAt, NOW);
  assert.equal(added.highlight.id, "hl-1");

  // Cambiar de color actualiza el mismo registro.
  const updated = toggleVerseHighlight(added.list, { ...baseVerse, color: "blue" }, LATER, "hl-2");
  assert.equal(updated.action, "updated");
  assert.equal(updated.list.length, 1);
  assert.equal(updated.highlight.id, "hl-1");
  assert.equal(updated.highlight.color, "blue");
  assert.equal(updated.highlight.createdAt, NOW);
  assert.equal(updated.highlight.updatedAt, LATER);

  // Mismo color: quita.
  const removed = toggleVerseHighlight(updated.list, { ...baseVerse, color: "blue" }, LATER, "hl-3");
  assert.equal(removed.action, "removed");
  assert.deepEqual(removed.list, []);
  assert.equal(removed.highlight.id, "hl-1");

  // Misma referencia en otra versión es otro resaltado.
  const rv = toggleVerseHighlight([], baseVerse, NOW, "hl-rv1909");
  const other = toggleVerseHighlight(rv.list, { ...baseVerse, versionId: "rv1865", color: "yellow" }, LATER, "hl-rv1865");
  assert.equal(other.action, "added");
  assert.equal(other.list.length, 2);
  assert.equal(findVerseHighlight(other.list, { ...baseVerse, versionId: "rv1865" })?.id, "hl-rv1865");
  const onlyRv1909 = removeVerseHighlight(other.list, baseVerse);
  assert.deepEqual(
    onlyRv1909.map((h) => h.id),
    ["hl-rv1865"]
  );
});

test("frase: añadir, actualizar color, quitar y no afectar al resaltado de versículo", () => {
  const verseAdded = toggleVerseHighlight([], baseVerse, NOW, "hl-v");
  const phrase = {
    versionId: "rv1909",
    bookFile: "01",
    chapter: 1,
    verse: 1,
    segmentId: "10001001001",
    start: 15,
    end: 19,
    text: "creó",
    ref: "Génesis 1:1",
    color: "pink",
  };
  const added = togglePhraseHighlight(verseAdded.list, phrase, NOW, "hl-p1");
  assert.equal(added.action, "added");
  assert.equal(added.list.length, 2);
  assert.equal(added.highlight.scope, "phrase");
  assert.equal(added.highlight.start, 15);
  assert.equal(added.highlight.end, 19);

  // Mismo rango, otro color: actualiza.
  const recolored = togglePhraseHighlight(added.list, { ...phrase, color: "orange" }, LATER, "hl-p2");
  assert.equal(recolored.action, "updated");
  assert.equal(recolored.list.length, 2);
  assert.equal(recolored.list.find((h) => h.id === "hl-p1")?.color, "orange");

  // Mismo rango y mismo color: quita solo la frase.
  const removed = togglePhraseHighlight(recolored.list, { ...phrase, color: "orange" }, LATER, "hl-p3");
  assert.equal(removed.action, "removed");
  assert.equal(removed.list.length, 1);
  assert.equal(removed.list[0].id, "hl-v");

  // Rango distinto crea otro resaltado de frase.
  const second = togglePhraseHighlight(
    recolored.list,
    { ...phrase, start: 0, end: 2, text: "En", color: "blue" },
    LATER,
    "hl-p4"
  );
  assert.equal(second.action, "added");
  assert.equal(second.list.filter((h) => h.scope === "phrase").length, 2);
});

test("lista: filtros por color y versión, y orden por reciente o referencia", () => {
  const list = [
    {
      ...baseVerse,
      id: "a",
      scope: "verse",
      color: "yellow",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-03T00:00:00.000Z",
    },
    {
      ...baseVerse,
      id: "b",
      versionId: "rv1865",
      verse: 2,
      ref: "Génesis 1:2",
      scope: "verse",
      color: "blue",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      ...baseVerse,
      id: "c",
      bookFile: "43",
      chapter: 3,
      verse: 16,
      ref: "Juan 3:16",
      scope: "phrase",
      start: 0,
      end: 4,
      color: "blue",
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-01-04T00:00:00.000Z",
    },
  ];
  assert.deepEqual(
    filterHighlights(list, { color: "blue" }).map((h) => h.id),
    ["b", "c"]
  );
  assert.deepEqual(
    filterHighlights(list, { versionId: "rv1909" }).map((h) => h.id),
    ["a", "c"]
  );
  assert.deepEqual(
    filterHighlights(list, { color: "blue", versionId: "rv1909" }).map((h) => h.id),
    ["c"]
  );
  assert.equal(filterHighlights(list, { color: "all", versionId: "all" }).length, 3);
  assert.deepEqual(
    sortHighlights(list, "recent").map((h) => h.id),
    ["c", "a", "b"]
  );
  assert.deepEqual(
    sortHighlights(list, "ref").map((h) => h.id),
    ["a", "b", "c"]
  );
});

test("acciones: validación de borrador y ajustes por defecto normalizados", () => {
  assert.deepEqual(validateActionDraft({ name: "Cita WhatsApp", template: "{text} ({ref})" }), { ok: true });
  const noName = validateActionDraft({ name: "   ", template: "{text}" });
  assert.equal(noName.ok, false);
  if (!noName.ok) assert.match(noName.error, /nombre/i);
  const noTemplate = validateActionDraft({ name: "Cita", template: "  " });
  assert.equal(noTemplate.ok, false);
  if (!noTemplate.ok) assert.match(noTemplate.error, /plantilla/i);

  const base = defaultSettings();
  assert.equal(base.defaultColor, "yellow");
  assert.equal(base.citationTemplate, DEFAULT_CITATION_TEMPLATE);
  assert.equal(Object.keys(base.builtinActions).length, BUILTIN_ACTIONS.length);
  for (const b of BUILTIN_ACTIONS) {
    assert.equal(base.builtinActions[b.id].enabled, true);
  }

  // Ajustes parciales o corruptos se mezclan con los valores por defecto.
  const merged = normalizeSettings({
    defaultColor: "purple",
    builtinActions: { compartir: { enabled: false, order: 0 } },
    citationTemplate: "{text} — {ref}",
  });
  assert.equal(merged.defaultColor, "purple");
  assert.equal(merged.builtinActions.compartir.enabled, false);
  assert.equal(merged.builtinActions.compartir.order, 0);
  assert.equal(merged.builtinActions.resaltar.enabled, true);
  assert.equal(merged.citationTemplate, "{text} — {ref}");

  const broken = normalizeSettings({ defaultColor: "neon", citationTemplate: "   " });
  assert.equal(broken.defaultColor, "yellow");
  assert.equal(broken.citationTemplate, DEFAULT_CITATION_TEMPLATE);
  assert.equal(normalizeSettings(null).defaultColor, "yellow");
});
