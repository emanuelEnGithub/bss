// Pruebas de presentación de comentarios (agrupación, jerarquía, eras vacías,
// traducción por bloque y texto largo). Sin navegador: usan la capa pura de la UI.
// Ejecutar: node --test tests/commentaries-view.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import {
  collectWorkViews,
  deriveAuthorFromWork,
  escapeCommentHtml,
  groupCommentaryViews,
  plainTextToHtml,
  renderCommentariesHtml,
  isAutoTranslated,
  renderWorkGroupHtml,
  resolveAuthor,
  workFragments,
} from "../src/core/commentariesView.ts";

const root = process.cwd();
const json = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));
const index = json("public/data/commentaries/index.json");

/** Replica en memoria de loadCommentaryForVerse (sin fetch/IndexedDB). */
function loadGroups(book, chapter, verse) {
  const groups = [];
  for (const era of index.eras) {
    if (era.pending || !Array.isArray(era.books?.[book]) || !era.books[book].includes(chapter)) continue;
    const rel = `public/data/commentaries/${era.id}/${book}/${chapter}.json`;
    if (!existsSync(path.join(root, rel))) continue;
    const entries = json(rel).entries || [];
    const hits = entries.filter((e) => e.from <= verse && verse <= e.to);
    if (hits.length === 0) continue;
    const byAuthor = new Map();
    for (const entry of hits) {
      if (!byAuthor.has(entry.author)) byAuthor.set(entry.author, { name: entry.author, entries: [] });
      byAuthor.get(entry.author).entries.push(entry);
    }
    groups.push({ era: era.id, name: era.name, authors: [...byAuthor.values()] });
  }
  return groups;
}

test("comentarios UI: Hexaemeron en Génesis 1:1 se agrupa en un solo bloque con autor H2 y 3 fragmentos", () => {
  const groups = loadGroups("01", 1, 1);
  const views = groupCommentaryViews(groups);
  const patristic = views.find((v) => v.era === "patristic");
  assert.ok(patristic, "debe existir la temporada patrística");
  const basilio = patristic.authors.find((a) => a.name === "Basilio de Cesarea");
  assert.ok(basilio, "autor visible: Basilio de Cesarea");
  assert.equal(basilio.works.length, 1, "una sola obra para Hexaemeron en 1:1");
  const work = basilio.works[0];
  assert.match(work.work, /^The Hexaemeron/);
  assert.equal(work.ref, "Génesis 1:1");
  assert.equal(work.entries.length, 3, "los 3 fragmentos van dentro del mismo bloque");

  const fragments = workFragments(work.entries);
  assert.equal(fragments.length, 3);
  fragments.forEach((f, i) => {
    assert.ok(f.subtitle.startsWith(`Fragmento ${i + 1}/3`), `subtítulo de fragmento: ${f.subtitle}`);
    assert.match(f.subtitle, /Homily I\. In the Beginning/);
    assert.ok(!/<p>Homily I\. In the Beginning/.test(f.html), "no debe repetir la línea de cabecera en el cuerpo");
  });

  const rendered = renderCommentariesHtml(groups, []);
  assert.match(rendered, /<h2 class="comm-author-name">Basilio de Cesarea<\/h2>/);
  assert.equal((rendered.match(/<span class="comm-work-title">The Hexaemeron/g) || []).length, 1, "cabecera de obra una sola vez");
  assert.equal((rendered.match(/data-action="translate-block"/g) || []).length >= 1, true);
  assert.equal((rendered.match(/class="comm-entry-meta"/g) || []).length, 0, "sin meta repetida por fragmento");

  const workHtml = renderWorkGroupHtml(work, { open: true });
  assert.equal((workHtml.match(/data-action="translate-block"/g) || []).length, 1, "un solo botón para todo el bloque");
  assert.match(workHtml, /Traducir todo el bloque/);
  assert.equal((workHtml.match(/class="comm-lang"/g) || []).length, 1, "etiqueta de idioma discreta una sola vez");
  assert.equal((workHtml.match(/class="comm-entry comm-fragment"/g) || []).length, 3);
});

test("comentarios UI: si author es título de obra se mapea al autor canónico en la capa de presentación", () => {
  assert.equal(deriveAuthorFromWork("The Hexaemeron — Homily I. In the Beginning"), "Basilio de Cesarea");
  assert.equal(resolveAuthor({ author: "The Hexaemeron", work: "The Hexaemeron — Homily I" }), "Basilio de Cesarea");
  assert.equal(
    resolveAuthor({ author: "The Hexaemeron — Homily I. In the Beginning", work: "The Hexaemeron — Homily I" }),
    "Basilio de Cesarea"
  );
  assert.equal(resolveAuthor({ author: "Adam Clarke", work: "Comentario y notas críticas" }), "Adam Clarke");
});

test("comentarios UI: eras sin entradas para el versículo no se renderizan (Génesis 1:10 oculta Reforma)", () => {
  const groups = loadGroups("01", 1, 10);
  const eraIds = groupCommentaryViews(groups).map((v) => v.era);
  assert.ok(!eraIds.includes("reformation"), "Reforma no debe aparecer si no tiene entradas para 1:10");
  const rendered = renderCommentariesHtml(groups, []);
  assert.ok(!/<h1 class="comm-era-title">Reforma<\/h1>/.test(rendered), "sin encabezado de era vacía");
  assert.ok(rendered.includes('class="comm-era-title"'), "deben quedar temporadas con entradas");

  // También se filtran grupos con autores/entradas vacías.
  const entry = json("public/data/commentaries/patristic/01/1.json").entries.find((e) => e.from <= 1 && 1 <= e.to);
  const synthetic = renderCommentariesHtml(
    [
      { era: "reformation", name: "Reforma", authors: [] },
      { era: "patristic", name: "Padres de la Iglesia", authors: [{ name: "Vacío", entries: [] }] },
      { era: "modern", name: "Modernos", authors: [{ name: "Autor Real", entries: [{ ...entry, author: "Autor Real" }] }] },
    ],
    []
  );
  assert.ok(!synthetic.includes("Reforma"), "era sin entradas oculta");
  assert.ok(!synthetic.includes("Vacío"), "autor sin entradas oculto");
  assert.ok(synthetic.includes("Autor Real"));
  assert.ok(synthetic.includes("Padres de la Iglesia") === false, "era sin entradas reales oculta");
});

test("comentarios UI: texto largo de Adam Clarke en Génesis 1:1 se renderiza completo", () => {
  const groups = loadGroups("01", 1, 1);
  const blocks = collectWorkViews(groups);
  const clarkeWorks = [...blocks.values()].filter(
    (w) => w.author === "Adam Clarke" && w.work === "Comentario y notas críticas de la Santa Biblia"
  );
  assert.equal(clarkeWorks.length, 2, "Adam Clarke tiene bloque 1:1 y bloque capítulo 1");
  const longWork = clarkeWorks.find((w) => w.ref === "Génesis 1:1");
  assert.ok(longWork);
  const entry = longWork.entries[0];
  assert.ok((entry.text_en || "").length > 15000, "el comentario largo conserva su texto completo");
  const html = renderWorkGroupHtml(longWork, { open: true });
  const tail = (entry.text_en || "").trim().slice(-60);
  assert.ok(html.includes(escapeCommentHtml(tail)), "el final del comentario está presente (sin truncar)");
  assert.ok(html.includes(plainTextToHtml(entry.text_en)), "cuerpo completo convertido a HTML");
  assert.ok(html.length > 18000);
});

test("comentarios UI: español por defecto y sin botón de traducción si no hace falta", () => {
  const groups = loadGroups("01", 1, 1);
  const blocks = [...collectWorkViews(groups).values()];
  const wesley = blocks.find((w) => w.author === "John Wesley");
  assert.ok(wesley && wesley.entries.every((e) => e.text_es));
  const wesleyHtml = renderWorkGroupHtml(wesley, { open: true });
  assert.ok(!wesleyHtml.includes("Traducir todo el bloque"));
  assert.ok(!wesleyHtml.includes("en inglés"));

  const rendered = renderCommentariesHtml(groups, []);
  assert.ok(rendered.includes("Comentarios sobre la Biblia"), "obra española visible");
  assert.ok(rendered.includes("Juan Calvino"), "autor español visible");
  assert.ok(!wesleyHtml.includes("Traducción automática no revisada"), "una fuente ya en español no lleva insignia");
});

test("comentarios UI: bloques con original inglés y text_es llevan insignia de traducción automática no revisada", () => {
  const groups = loadGroups("01", 1, 1);
  const blocks = [...collectWorkViews(groups).values()];
  const work = blocks.find((w) => w.entries.some((e) => e.text_en && e.text_es));
  assert.ok(work, "debe haber un bloque traducido automáticamente");
  const expected = work.entries.filter((e) => e.text_en && e.text_es).length;
  assert.ok(expected > 0);
  assert.equal(isAutoTranslated(work.entries.find((e) => e.text_en && e.text_es)), true);
  assert.equal(isAutoTranslated({ text_es: "solo español" }), false);
  assert.equal(isAutoTranslated({ text_en: "only english" }), false);

  const html = renderWorkGroupHtml(work, { open: true });
  const badges = (html.match(/class="comm-auto-badge">Traducción automática no revisada</g) || []).length;
  assert.equal(badges, expected, "una insignia por fragmento traducido automáticamente");
  assert.ok(html.includes("<span class=\"comm-auto-badge\">Traducción automática no revisada</span>"));

  const original = renderWorkGroupHtml(work, { open: true, showOriginal: true });
  assert.ok(!original.includes("comm-auto-badge"), "al ver el original no se marca traducción automática");

  const rendered = renderCommentariesHtml(groups, []);
  assert.ok(rendered.includes("Traducción automática no revisada"));
});
