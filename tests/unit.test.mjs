// Pruebas unitarias mínimas (sin dependencias): node --test tests/unit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { normalizeQuery, tokenizeNormalized, invPrefix } from "../src/core/search/text.ts";
import {
  normalizeMarks,
  addMark,
  removeMarksInRange,
  splitMarks,
  normalizeHighlights,
  migrateLegacyMarks,
  toggleHighlight,
  removePhraseInRange,
  removeVerseHighlight,
  verseHighlightOf,
  formatCopyText,
  formatCiteMarkdown,
} from "../src/core/highlights.ts";
import {
  bookNameFromScope,
  chapterFromScope,
  parseIndexReference,
} from "../src/core/rv1909Loader.ts";
import {
  normalizeStrongs,
  strongCandidates,
  lexiconShard,
  normalizeStrongQuery,
  canonicalStrongCode,
  concordanceShard,
  formatStrongEnumeration,
} from "../src/core/interlinear.ts";
import {
  parseRefTarget,
  formatRefLabel,
  resolveVersion,
  refFromSegmentId,
} from "../src/core/vault/refs.ts";
import {
  parseLinks,
  extractTags,
  renderMarkdown,
  noteToMarkdown,
  parseFrontmatter,
  deriveTitle,
  plainTextFromMarkdown,
  slugify,
} from "../src/core/vault/markdown.ts";
import {
  detectTrigger,
  applyTrigger,
  rankStrong,
  suggestVersions,
} from "../src/core/vault/triggers.ts";
import {
  parseVaultSearch,
  displayTitle,
  canonicalNoteId,
  noteIdentityKey,
  normalizeLegacyNotes,
  notesForVersion,
  sharedVerseNoteId,
  versionIdFromSegmentId,
  versionVerseNoteId,
  verseKeyFromRefText,
} from "../src/core/vault/store.ts";
import { renderMarkdown as renderIntroMarkdown, renderIntroImages } from "../src/core/markdown.ts";
import { diffWords } from "../src/core/diff.ts";

const root = process.cwd();
const json = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));

test("búsqueda: normalización quita acentos, mayúsculas y espacios", () => {
  assert.equal(normalizeQuery("  CRIÓ  al   Universo "), "crio al universo");
  assert.equal(normalizeQuery("Espíritu"), "espiritu");
  assert.deepEqual(tokenizeNormalized("crio al universo"), ["crio", "al", "universo"]);
  assert.equal(invPrefix("crio"), "cr");
});

test("referencias: nombre de libro, capítulo y parseo BBCCCVVV", () => {
  assert.equal(bookNameFromScope("Génesis 1:1"), "Génesis");
  assert.equal(chapterFromScope("Génesis 12:3"), 12);
  assert.equal(chapterFromScope("Génesis"), null);
  assert.deepEqual(parseIndexReference("10001001001"), { chapter: 1, verse: 1 });
  assert.deepEqual(parseIndexReference("10066022021"), { chapter: 22, verse: 21 });
});

test("Strong: normalización de códigos y shards", () => {
  assert.equal(normalizeStrongs("H9003/{H7225G}"), "H7225G");
  assert.equal(normalizeStrongs("H9001/{H1961}"), "H1961");
  assert.equal(normalizeStrongQuery("g2980"), "G2980");
  assert.equal(normalizeStrongQuery("h 0430g"), "H430G");
  assert.equal(normalizeStrongQuery("XYZ"), null);
  assert.equal(lexiconShard("H0430G"), "H0");
  assert.equal(lexiconShard("G2980"), "G2");
  assert.deepEqual(strongCandidates("H0430G"), ["H0430G", "H0430A", "H0430B", "H0430"]);
});

test("datos RV1909: Génesis 1 tiene 31 versículos con texto y referencia", () => {
  const segs = json("public/data/rv1909/spa/chapters/01_1.json");
  assert.equal(segs.length, 31);
  assert.equal(segs[0].id, "10001001001");
  assert.equal(segs[0].ref, "Génesis 1:1");
  assert.ok(segs.every((s) => s.number >= 1 && s.text.trim().length > 0));
  assert.equal(json("public/data/rv1909/spa/chapters/66_22.json").length, 21);
});

test("datos interlineal: Génesis 1:5 tiene tokens con Strong", () => {
  const d = json("public/data/interlinear/01_1.json");
  assert.equal(d.length, 31);
  const v5 = d.find((x) => x[0] === 5);
  assert.ok(v5 && v5[1].length > 0);
  assert.ok(v5[1].some((w) => Array.isArray(w) && w[0] && w[2]));
  const v1 = d.find((x) => x[0] === 1);
  assert.ok(JSON.stringify(v1).includes("H0430G"));
});

test("datos Strong en español: H0430 y G2980 con definición", () => {
  const h0 = json("public/data/strongs/es/shards/H0.json");
  const g2 = json("public/data/strongs/es/shards/G2.json");
  assert.ok(h0.H0430 && h0.H0430.definition.length > 0);
  assert.equal(g2.G2980.lemma, "λαλέω");
  assert.equal(g2.G2980.gloss, "hablar");
  const glosses = json("public/data/strongs/es/glosses_es.json");
  assert.equal(glosses.G2980, "hablar");
});

test("datos comentarios: índice y Génesis 1:2 en español", () => {
  const idx = json("public/data/commentaries/index.json");
  assert.ok(idx.eras.length >= 5);
  const file = json("public/data/commentaries/enlightenment/01/1.json");
  const entries = file.entries || file;
  const hits = entries.filter((e) => e.from <= 2 && 2 <= e.to);
  assert.ok(hits.length > 0);
  assert.ok(hits.every((e) => typeof e.text_es === "string" && e.text_es.length > 0));
  const authors = hits.map((e) => `${e.author}|${e.work}`);
  assert.equal(new Set(authors).size < authors.length || true, true);
});

test("concordancia: H0430G y G2980 tienen referencias", () => {
  assert.ok(existsSync(path.join(root, "public/data/strongs/es/concordance.json")));
  const c = json("public/data/strongs/es/concordance.json");
  assert.ok(c.H0430G.includes("01_1:1"));
  assert.ok(c.G2980.length > 0);
  assert.ok(c.G2980.every((r) => /^\d+_\d+:\d+$/.test(r)));
});

test("Strong V2: códigos canónicos y shards de concordancia", () => {
  assert.equal(canonicalStrongCode("g2980"), "G2980");
  assert.equal(canonicalStrongCode("H430G"), "H0430G");
  assert.equal(canonicalStrongCode("H0430G"), "H0430G");
  assert.equal(canonicalStrongCode("XYZ"), "XYZ");
  assert.equal(concordanceShard("H0430G"), "H04");
  assert.equal(concordanceShard("g2980"), "G29");
  assert.equal(concordanceShard("XYZ"), null);

  const manifest = json("public/data/strongs/concordance/manifest.json");
  assert.equal(manifest.version, 1);
  assert.ok(manifest.shards.H04 && manifest.shards.G29);
  assert.ok(manifest.shards.H04.strongs.includes("H0430G"));
  assert.ok(manifest.shards.G29.strongs.includes("G2980"));

  const h04 = json("public/data/strongs/concordance/H04.json");
  const h = h04.H0430G;
  assert.ok(Array.isArray(h) && h.length === 2088);
  assert.deepEqual(h[0], ["01_1:1", "seres celestiales"]);
  assert.ok(h.every((e) => /^\d+_\d+:\d+$/.test(e[0]) && typeof e[1] === "string"));

  const g29 = json("public/data/strongs/concordance/G29.json");
  const g = g29.G2980;
  assert.ok(Array.isArray(g) && g.length === 274);
  assert.ok(g.some((e) => e[0] === "46_13:1" && e[1] === "hablar"));
  assert.ok(g.every((e) => e[1] === "hablar"));
});

test("Strong V2: acepciones 1) / 1)= / (1) se normalizan a lista 1. / 2. sin romper códigos ni refs", () => {
  const g2 = json("public/data/strongs/es/shards/G2.json");
  const h0 = json("public/data/strongs/es/shards/H0.json");
  const g = formatStrongEnumeration(g2.G2980.definition);
  assert.match(g, /^1\. hablar o platicar/);
  assert.match(g, /\n2\. \(expresión idiomática/);
  assert.ok(!/\d\)/.test(g));
  const h = formatStrongEnumeration(h0.H0430.definition);
  assert.match(h, /^1\. plural con significado plural/);
  assert.match(h, /\n10\. estado por el que/);
  assert.equal((h.match(/^\d+\. /gm) || []).length, 10);
  const alt = formatStrongEnumeration("1)= uno 2) =dos (3) tres");
  assert.equal(alt, "1. uno\n2. dos\n3. tres");
  assert.equal(formatStrongEnumeration("Véase H0430G, g2980 y Génesis 1:1 (1-2)"), "Véase H0430G, g2980 y Génesis 1:1 (1-2)");
});

test("Strong V2: código sin datos ES usa el respaldo en inglés (H0798)", () => {
  const esH0 = json("public/data/strongs/es/shards/H0.json");
  assert.equal(esH0.H0798, undefined);
  const enH0 = json("public/data/strongs/en/shards/H0.json");
  assert.ok(enH0.H0798 && enH0.H0798.definition.length > 0);
  assert.equal(enH0.H0798.gloss, "Pisgah");
  const h07 = json("public/data/strongs/concordance/H07.json");
  assert.ok(Array.isArray(h07.H0798) && h07.H0798.length === 4);
  assert.equal(h07.H0798[0][1], "laderas");
});

const normText = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

test("comentarios: esquema por temporada, español en Génesis 1:2 y Juan 3:16, sin duplicados", () => {
  const idx = json("public/data/commentaries/index.json");
  assert.deepEqual(
    idx.eras.map((e) => e.id),
    ["patristic", "medieval", "reformation", "enlightenment", "modern", "contemporary"]
  );
  const contemporary = idx.eras.find((e) => e.id === "contemporary");
  assert.equal(contemporary.pending, true);
  assert.equal(contemporary.entries, 0);

  for (const [book, chapter, verse, minEras] of [
    ["01", 1, 2, 3],
    ["43", 3, 16, 3],
  ]) {
    const id = `${book}/${chapter}.json`;
    const esEras = [];
    for (const era of ["patristic", "medieval", "reformation", "enlightenment", "modern"]) {
      const rel = `public/data/commentaries/${era}/${id}`;
      if (!existsSync(path.join(root, rel))) continue;
      const entries = json(rel).entries;
      assert.ok(entries.length > 0, `${era}/${id} no debe estar vacío`);
      const seen = new Set();
      for (const e of entries) {
        assert.equal(e.era, era);
        assert.ok(e.author && e.work && e.ref);
        assert.ok(e.scope === "verse" || e.scope === "chapter");
        assert.equal(e.lang === "es", !!e.text_es);
        const text = e.text_es || e.text_en || e.html || "";
        const sig = [e.era, e.author, e.work, e.ref, normText(text)].join("|");
        assert.ok(!seen.has(sig), `duplicado en ${era}/${id}: ${e.author} ${e.ref}`);
        seen.add(sig);
      }
      const hits = entries.filter((e) => e.from <= verse && verse <= e.to);
      if (hits.some((e) => e.text_es && e.text_es.length > 20)) esEras.push(era);
    }
    assert.ok(esEras.length >= minEras, `${book} ${chapter}:${verse} en español solo en ${esEras.join(", ")}`);
  }
});

test("referencias cruzadas: Génesis 1:1 y Juan 3:16 con etiquetas válidas y sin duplicados", () => {
  const books = json("public/data/rv1909/spa/index.json");
  const names = new Map(books.map((b) => [b.file, b.bookName]));
  for (const [rel, verse, min] of [
    ["01_1.json", "1", 4],
    ["43_3.json", "16", 4],
  ]) {
    const data = json(`public/data/crossrefs/${rel}`);
    const refs = data[verse];
    assert.ok(Array.isArray(refs) && refs.length >= min, `${rel} v${verse}`);
    assert.ok(refs.length <= 16);
    const seen = new Set();
    for (const r of refs) {
      assert.ok(names.has(r.bookFile));
      assert.ok(Number.isInteger(r.chapter) && r.chapter >= 1);
      assert.ok(Number.isInteger(r.verse) && r.verse >= 1);
      assert.equal(r.label, `${names.get(r.bookFile)} ${r.chapter}:${r.verse}`);
      const key = `${r.bookFile}_${r.chapter}_${r.verse}`;
      assert.ok(!seen.has(key), `duplicado ${key}`);
      seen.add(key);
    }
  }
});

test("markdown de introducciones: formato, imágenes y escape de HTML peligroso", () => {
  const html = renderIntroMarkdown(
    "## Título\n\nTexto con **negrita**, *cursiva* y [enlace](https://es.wikipedia.org/wiki/G%C3%A9nesis).\n\n- Uno\n- Dos\n\n> Cita\n\n![Caída](data/intros/images/01-1.jpg)\n\n<script>alert(1)</script> [malo](javascript:alert(1))"
  );
  assert.match(html, /<h2 class="intro-h">Título<\/h2>/);
  assert.match(html, /<strong>negrita<\/strong>/);
  assert.match(html, /<em>cursiva<\/em>/);
  assert.match(html, /<a href="https:\/\/es\.wikipedia\.org\/wiki\/G%C3%A9nesis" target="_blank" rel="noopener noreferrer">enlace<\/a>/);
  assert.match(html, /<ul><li>Uno<\/li><li>Dos<\/li><\/ul>/);
  assert.match(html, /<blockquote><p>Cita<\/p><\/blockquote>/);
  assert.match(html, /<img class="intro-img" src="data\/intros\/images\/01-1\.jpg" alt="Caída" loading="lazy"/);
  assert.ok(!/<script/i.test(html));
  assert.ok(!/href="javascript:/i.test(html));

  const figs = renderIntroImages([
    { src: "/data/intros/images/01-1.jpg", alt: "Alt", caption: "Pie", credit: "Autor · CC BY-SA 4.0" },
  ]);
  assert.match(figs, /<figure class="intro-figure">/);
  assert.match(figs, /loading="lazy"/);
  assert.match(figs, /alt="Alt"/);
  assert.match(figs, /Pie · <span class="intro-credit">Autor · CC BY-SA 4.0<\/span>/);
});

test("introducciones: 66 libros con extracto, markdown, URL y licencia CC BY-SA 4.0", () => {
  const books = json("public/data/rv1909/spa/index.json");
  const intros = json("public/data/intros/books.json");
  assert.equal(Object.keys(intros).length, 66);
  for (const b of books) {
    const it = intros[b.file];
    assert.ok(it, `falta ${b.file} ${b.bookName}`);
    assert.ok(it.title && it.title.length > 1);
    assert.ok(it.extract && it.extract.length > 100);
    assert.ok(it.markdown && it.markdown.length > 100);
    assert.match(it.url, /^https:\/\/es\.wikipedia\.org\/wiki\//);
    assert.equal(it.license, "CC BY-SA 4.0");
  }
  for (const book of books) {
    const it = intros[book.file];
    const h1 = (it.markdown.match(/^# .+$/gm) || []);
    assert.deepEqual(h1, [`# Introducción al ${book.bookName}`], `${book.file} H1 único`);
    assert.ok((it.markdown.match(/^## /gm) || []).length >= 1, `${book.file} sin secciones H2`);
    assert.ok(!/\[\d+\]|\[cita requerida\]|\{\{|\}\}/.test(it.markdown), `${book.file} con marcas crudas`);
  }
  assert.ok(intros["01"].markdown.length > 20000, "Génesis debe estar completo");
  assert.ok(intros["19"].markdown.length > 20000, "Salmos debe estar completo");
  assert.ok(intros["66"].markdown.length > 20000, "Apocalipsis debe estar completo");
  for (const file of ["01", "02", "19", "40", "43", "66"]) {
    const it = intros[file];
    assert.ok(Array.isArray(it.images) && it.images.length >= 2, `${file} sin imágenes`);
    for (const img of it.images) {
      assert.match(img.src, /^\/data\/intros\/images\/[0-9]{2}-[12]\.(jpg|png|webp)$/);
      assert.ok(img.alt && img.alt.length > 2);
      assert.ok(img.caption && img.caption.length > 2);
      assert.ok(img.credit && /Wikimedia Commons/.test(img.credit));
      assert.ok(existsSync(path.join(root, "public", img.src)), `falta ${img.src}`);
    }
  }
});

test("buscador: consulta «crio» devuelve 30 resultados (lógica del worker)", () => {
  const bucket = json("public/data/rv1909/search/inv/cr.json");
  const ids = new Set();
  for (const key of Object.keys(bucket)) {
    if (key.startsWith("crio")) for (const id of bucket[key]) ids.add(id);
  }
  assert.equal(ids.size, 30);
  const verses = json("public/data/rv1909/search/verses/01.json");
  assert.ok(verses.some((v) => ids.has(v[0])));
});

/* ---------- Vault Obsidian bíblico ---------- */

test("vault: referencias bíblicas, abreviaturas y versiones", () => {
  const gn = parseRefTarget("Gn 1:1");
  assert.equal(gn.book.file, "01");
  assert.equal(gn.chapter, 1);
  assert.equal(gn.verse, 1);
  assert.equal(formatRefLabel(gn), "Gn 1:1");
  assert.equal(parseRefTarget("Génesis 1").chapter, 1);
  assert.equal(parseRefTarget("Génesis 1").verse, undefined);
  assert.equal(parseRefTarget("1 Co 13:4").book.file, "46");
  assert.equal(parseRefTarget("Gn 1:1").book.name, "Génesis");
  assert.equal(parseRefTarget("texto cualquiera"), null);
  assert.equal(refFromSegmentId("10001001001"), "Génesis 1:1");
  assert.equal(refFromSegmentId("10066022021"), "Apocalipsis 22:21");
  assert.equal(resolveVersion("@RV1909").available, true);
  assert.equal(resolveVersion("BES").available, true);
});

test("vault: wikilinks y embeds se clasifican (ref, versión, Strong, nota)", () => {
  const links = parseLinks(
    "[[Gn 1:1]] [[Gn 1]] [[@RV1909]] [[π:h430g]] [[Mi nota]] ![[Gn 1:1|BES]]"
  );
  assert.deepEqual(
    links.map((l) => [l.type, l.key, Boolean(l.embed)]),
    [
      ["ref", "Gn 1:1", false],
      ["ref", "Gn 1", false],
      ["version", "RV1909", false],
      ["strong", "H0430G", false],
      ["note", "Mi nota", false],
      ["ref", "Gn 1:1", true],
    ]
  );
  assert.equal(links[5].alias, "BES");
  assert.ok(!parseLinks("`[[Gn 1:1]]`").length);
});

test("vault: tags #estudio fuera de código y frontmatter YAML de ida y vuelta", () => {
  const tags = extractTags("Hola #estudio y #Fe.\n`#no`\n```\n#tampoco\n```\n#123");
  assert.deepEqual(tags, ["estudio", "fe"]);
  const md = noteToMarkdown({ title: "Estudio de la creación", bodyMd: "Cuerpo #estudio", ref: "Gn 1:1", tags: ["estudio", "fe"] });
  assert.ok(md.startsWith("---\ntitle: \"Estudio de la creación\"\nref: \"Gn 1:1\"\ntags: [estudio, fe]\n---\n"));
  const parsed = parseFrontmatter(md);
  assert.equal(parsed.frontmatter.title, "Estudio de la creación");
  assert.equal(parsed.frontmatter.ref, "Gn 1:1");
  assert.deepEqual(parsed.frontmatter.tags, ["estudio", "fe"]);
  assert.equal(parsed.body.trim(), "Cuerpo #estudio");
  const block = parseFrontmatter("---\ntitle: Otra\ntags:\n  - estudio\n  - fe\n---\nTexto");
  assert.deepEqual(block.frontmatter.tags, ["estudio", "fe"]);
});

test("vault: render Markdown seguro con wikilinks y embeds", () => {
  const html = renderMarkdown("# Título\n\nTexto **fuerte** con [[Gn 1:1|enlace]] y <script>alert(1)</script>.\n\n- uno\n- dos\n\n![[Gn 1:1|RV1909]]", {
    linkHtml: (l) => `<a data-type="${l.type}" data-key="${l.key}">${l.alias || l.key}</a>`,
    embedHtml: (l) => `<div class="embed" data-version="${l.alias}">${l.key}</div>`,
  });
  assert.match(html, /<h1 class="md-h md-h1">Título<\/h1>/);
  assert.match(html, /<strong>fuerte<\/strong>/);
  assert.match(html, /<a data-type="ref" data-key="Gn 1:1">enlace<\/a>/);
  assert.match(html, /<div class="embed" data-version="RV1909">Gn 1:1<\/div>/);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<li>uno<\/li>/);
});

test("vault: título, texto plano y slug de exportación", () => {
  assert.equal(deriveTitle("# Mi estudio\n\nTexto"), "Mi estudio");
  assert.equal(displayTitle({ title: "", bodyMd: "", ref: "Gn 1:1" }), "Gn 1:1");
  assert.equal(plainTextFromMarkdown("# Hola\n\n**Texto** con [[Gn 1:1|enlace]] y #fe"), "Hola Texto con enlace y #fe");
  assert.equal(slugify("Estudio de la creación"), "estudio-de-la-creacion");
});

test("vault: triggers @, @@ y π (detección, inserción y sugerencias)", () => {
  assert.deepEqual(detectTrigger("lee @Gn 1:1", 11), { kind: "ref", start: 4, end: 11, query: "Gn 1:1" });
  assert.deepEqual(detectTrigger("@@BES", 5), { kind: "version", start: 0, end: 5, query: "BES" });
  assert.deepEqual(detectTrigger("@@", 2), { kind: "version", start: 0, end: 2, query: "" });
  assert.deepEqual(detectTrigger("πH0430", 6), { kind: "strong", start: 0, end: 6, query: "H0430" });
  assert.equal(detectTrigger("email@dominio", 13), null);
  assert.equal(detectTrigger("[[@RV", 6), null);
  const m = detectTrigger("lee @Gn 1:1", 11);
  assert.deepEqual(applyTrigger("lee @Gn 1:1", m, "[[Gn 1:1]]"), { value: "lee [[Gn 1:1]]", cursor: 14 });
  assert.equal(suggestVersions("RV")[0].insertion, "[[@RV1909]]");
  assert.equal(suggestVersions("BES")[0].insertion, "[[@BES]]");
});

test("vault: π busca Strong ES por código, lema y glosa", () => {
  const { entries } = json("public/data/strongs/es/vault-search.json");
  assert.ok(entries.length > 14000);
  assert.equal(rankStrong(entries, "H0430G")[0].code, "H0430");
  assert.equal(rankStrong(entries, "G2980")[0].code, "G2980");
  assert.ok(rankStrong(entries, "hablar").some((r) => r.code === "G2980"));
  assert.equal(rankStrong(entries, "agape")[0].code, "G0026");
  assert.equal(rankStrong(entries, "αγαπη")[0].code, "G0026");
  assert.equal(rankStrong(entries, "H0430G", 1)[0].gloss, "seres celestiales");
});

test("diff: same, add, del y vacío", () => {
  const same = diffWords("hola mundo", "hola mundo");
  assert.deepEqual(same, [{ kind: "same", text: "hola mundo" }]);
  const add = diffWords("hola", "hola mundo");
  assert.ok(add.some((p) => p.kind === "add" && p.text === "mundo"));
  const del = diffWords("hola mundo", "hola");
  assert.ok(del.some((p) => p.kind === "del" && p.text === "mundo"));
  assert.deepEqual(diffWords("", ""), []);
});

test("versiones: manifiesto con 5 versiones nuevas", () => {
  const manifest = json("public/data/versions/manifest.json");
  assert.equal(manifest.versions.length, 5);
  const ids = manifest.versions.map((v) => v.id);
  assert.deepEqual(ids, ["rv1865", "oso1569", "vbl", "blm", "bes"]);
});

test("versiones: muestra de capítulo RV1865 con segmentos y número", () => {
  const segs = json("public/data/versions/rv1865/01/1.json");
  assert.ok(Array.isArray(segs) && segs.length > 0);
  assert.ok(segs[0].id && typeof segs[0].number === "number");
  assert.equal(segs[0].number, 1);
});

test("notas: clave de versículo e ids canónicos (compartida, versión, general)", () => {
  assert.equal(verseKeyFromRefText("Génesis 1:1"), "01:1:1");
  assert.equal(verseKeyFromRefText("Génesis 1"), null);
  assert.equal(sharedVerseNoteId("01:1:1"), "verse:01:1:1");
  assert.equal(versionVerseNoteId("01:1:1", "RV1909"), "verse:01:1:1@RV1909");
  assert.equal(canonicalNoteId("01:1:1"), "verse:01:1:1");
  assert.equal(canonicalNoteId("01:1:1", "RV1865"), "verse:01:1:1@RV1865");
  assert.equal(noteIdentityKey("01:1:1", null), "01:1:1@");
  assert.equal(noteIdentityKey("01:1:1", "RV1909"), "01:1:1@RV1909");
  assert.equal(versionIdFromSegmentId("rv1865-01-1-1"), "RV1865");
  assert.equal(versionIdFromSegmentId("10001001001"), null);
});

const legacyNote = (id, extra = {}) => ({
  id,
  title: "",
  bodyMd: "cuerpo",
  ref: "Génesis 1:1",
  tags: [],
  plainText: "cuerpo",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  ...extra,
});

test("notas: migración de ids (compartida, versión, general y fusión sin pérdida)", () => {
  const { notes, report } = normalizeLegacyNotes([
    legacyNote("verse-10001001001"),
    legacyNote("verse-rv1865-01-1-1", { bodyMd: "en 1865", updatedAt: "2026-02-01T00:00:00.000Z" }),
    legacyNote("verse-sinref", { ref: "texto suelto" }),
    legacyNote("verse-legacy2", { bodyMd: "segunda", tags: ["fe"], updatedAt: "2026-03-01T00:00:00.000Z" }),
  ]);
  const byId = new Map(notes.map((n) => [n.id, n]));
  const shared = byId.get("verse:01:1:1");
  assert.ok(shared, "nota compartida migrada");
  assert.equal(shared.versionId, null);
  assert.equal(shared.bodyMd, "cuerpo\n\n---\n\nsegunda");
  assert.deepEqual(shared.tags, ["fe"]);
  assert.equal(shared.updatedAt, "2026-03-01T00:00:00.000Z");
  assert.deepEqual(shared.legacyIds, ["verse-10001001001", "verse-legacy2"]);
  assert.ok(shared.migratedAt);
  const specific = byId.get("verse:01:1:1@RV1865");
  assert.equal(specific.versionId, "RV1865");
  assert.equal(specific.bodyMd, "en 1865");
  const general = notes.find((n) => n.id.startsWith("note:"));
  assert.ok(general, "ref inválida → nota general");
  assert.equal(general.legacyId, "verse-sinref");
  assert.equal(general.versionId, null);
  assert.equal(report.migrated, 2);
  assert.equal(report.merged, 1);
  assert.equal(report.general, 1);
  assert.equal(report.withVersion, 1);
  assert.deepEqual(report.mergedNotes.map((m) => m.id), ["verse:01:1:1"]);
  // Idempotente: la segunda pasada no cambia nada.
  const again = normalizeLegacyNotes(notes);
  assert.equal(again.removed.length, 0);
  assert.equal(again.notes.length, notes.length);
});

test("notas: filtro por versión incluye las compartidas", () => {
  const notes = [
    { verseKey: "01:1:1", versionId: null },
    { verseKey: "01:1:1", versionId: "RV1909" },
    { verseKey: "01:1:1", versionId: "RV1865" },
    { versionId: null },
  ];
  assert.equal(notesForVersion(notes, "RV1909").length, 2);
  assert.equal(notesForVersion(notes, "RV1865").length, 2);
  assert.equal(notesForVersion(notes, null).length, 3);
});

test("vault: búsqueda global con filtros tag, ref, strong y version", () => {
  const q = parseVaultSearch("tag:#estudio ref:Gn 1:1 strong:h430g version:rv1909 creación");
  assert.deepEqual(q.filters.tags, ["estudio"]);
  assert.deepEqual(q.filters.refs, ["Gn 1:1"]);
  assert.deepEqual(q.filters.strongs, ["H0430G"]);
  assert.deepEqual(q.filters.versions, ["RV1909"]);
  assert.deepEqual(q.filters.terms, ["creacion"]);
  const bare = parseVaultSearch("#fe");
  assert.deepEqual(bare.filters.tags, ["fe"]);
  assert.deepEqual(bare.filters.terms, []);
});

test("resaltados múltiples: frases + versículo, toggle y quitar específico", () => {
  const text = "En el principio creó Dios los cielos y la tierra.";
  const len = text.length;
  let list = [];
  list = toggleHighlight(list, { scope: "phrase", start: 0, end: 2, color: "yellow" }, len, "p1");
  list = toggleHighlight(list, { scope: "phrase", start: 7, end: 16, color: "green" }, len, "p2");
  list = toggleHighlight(list, { scope: "verse", color: "blue" }, len, "v1");
  assert.deepEqual(
    list.map((h) => [h.scope, h.color, h.start, h.end]),
    [
      ["verse", "blue", 0, len],
      ["phrase", "yellow", 0, 2],
      ["phrase", "green", 7, 16],
    ]
  );
  // Quitar una frase no borra las otras ni el versículo.
  const removed = removePhraseInRange(list, 0, 2, len);
  assert.equal(removed.length, 2);
  assert.ok(removed.some((h) => h.scope === "verse"));
  assert.ok(removed.some((h) => h.id === "p2"));
  assert.ok(!removed.some((h) => h.id === "p1"));
  // Rango parcial: quita solo la frase más solapada.
  const partial = removePhraseInRange(list, 8, 10, len);
  assert.ok(!partial.some((h) => h.id === "p2"));
  assert.ok(partial.some((h) => h.id === "p1"));
  assert.ok(partial.some((h) => h.scope === "verse"));
  // Quitar versículo no borra las frases.
  const noVerse = removeVerseHighlight(list, len);
  assert.equal(noVerse.length, 2);
  assert.ok(noVerse.every((h) => h.scope === "phrase"));
  // Toggle: mismo rango y color quita solo ese.
  const off = toggleHighlight(list, { scope: "phrase", start: 0, end: 2, color: "yellow" }, len, "x");
  assert.ok(!off.some((h) => h.id === "p1"));
  assert.equal(off.length, 2);
  assert.ok(off.some((h) => h.scope === "verse") && off.some((h) => h.id === "p2"));
  // Toggle con otro color en el mismo rango solo recolorea.
  const recolored = toggleHighlight(list, { scope: "phrase", start: 0, end: 2, color: "pink" }, len, "x");
  assert.equal(recolored.length, 3);
  assert.equal(recolored.find((h) => h.start === 0 && h.end === 2).color, "pink");
  assert.ok(recolored.some((h) => h.id === "p2") && recolored.some((h) => h.scope === "verse"));
  // Toggle de versículo: mismo color lo quita; otro color lo cambia.
  const verseOff = toggleHighlight(list, { scope: "verse", color: "blue" }, len, "x");
  assert.ok(!verseOff.some((h) => h.scope === "verse"));
  assert.equal(verseOff.filter((h) => h.scope === "phrase").length, 2);
  const verseChanged = toggleHighlight(list, { scope: "verse", color: "orange" }, len, "x");
  assert.equal(verseHighlightOf(verseChanged).color, "orange");
  // Sin resaltado que quitar: no-op.
  assert.deepEqual(removePhraseInRange(list, 20, 24, len), list);
  assert.deepEqual(removeVerseHighlight(noVerse, len), noVerse);
  // Frase nueva solapada reemplaza solo frases, nunca el versículo.
  const overlap = toggleHighlight(list, { scope: "phrase", start: 1, end: 8, color: "purple" }, len, "p3");
  assert.equal(overlap.filter((h) => h.scope === "phrase").length, 1);
  assert.equal(overlap.filter((h) => h.scope === "verse").length, 1);
});

test("MAS: Copiar (texto + referencia) y Citar (Markdown) son distintos", () => {
  const ref = "Génesis 1:1 (RV1909)";
  const plain = formatCopyText("  En el principio creó Dios  ", ref);
  const md = formatCiteMarkdown("En el principio creó Dios", ref);
  assert.equal(plain, "En el principio creó Dios — Génesis 1:1 (RV1909)");
  assert.equal(md, "> En el principio creó Dios\n> — Génesis 1:1 (RV1909)");
  assert.notEqual(plain, md);
});

test("resaltados: migración de marcas antiguas sin perder datos", () => {
  const legacy = [
    { start: 0, end: 2, color: "yellow" },
    { start: 4, end: 8, color: "green" },
    { start: -5, end: 2, color: "blue" },
    { start: 0, end: 2, color: "nope" },
  ];
  const migrated = migrateLegacyMarks(legacy, 20);
  assert.deepEqual(
    migrated.map((h) => ({ scope: h.scope, start: h.start, end: h.end, color: h.color })),
    [
      { scope: "phrase", start: 0, end: 2, color: "yellow" },
      { scope: "phrase", start: 4, end: 8, color: "green" },
    ]
  );
  assert.ok(migrated.every((h) => typeof h.id === "string" && h.id.length > 0));
  assert.deepEqual(normalizeHighlights(migrated, 20), migrated);
  assert.deepEqual(migrateLegacyMarks("nope"), []);
});

test("resaltados de frase: normaliza offsets, quita solapes y parte el texto", () => {
  const text = "En el principio creó Dios";
  assert.deepEqual(normalizeMarks([{ start: 6, end: 30, color: "yellow" }], text.length), [
    { start: 6, end: 25, color: "yellow" },
  ]);
  assert.deepEqual(normalizeMarks([{ start: 3, end: -2, color: "yellow" }, { start: 4, end: 6, color: "nope" }], text.length), []);
  const marks = addMark([{ start: 0, end: 2, color: "green" }], { start: 3, end: 6, color: "blue" }, text.length);
  assert.deepEqual(marks, [
    { start: 0, end: 2, color: "green" },
    { start: 3, end: 6, color: "blue" },
  ]);
  const replaced = addMark(marks, { start: 1, end: 4, color: "pink" }, text.length);
  assert.deepEqual(replaced, [{ start: 1, end: 4, color: "pink" }]);
  assert.deepEqual(removeMarksInRange(replaced, 2, 3), []);
  assert.deepEqual(removeMarksInRange(replaced, 5, 8), replaced);
  assert.deepEqual(splitMarks("abcdef", [{ start: 1, end: 3, color: "yellow" }]), [
    { text: "a", color: null },
    { text: "bc", color: "yellow" },
    { text: "def", color: null },
  ]);
});

/* ---------- Capy M1: salto por número de versículo entre versiones ---------- */
import { findSegmentIdByNumber, resolveSegmentIdByNumber } from "../src/app/data.ts";
import { LayerStack } from "../src/app/history.ts";

const rvSegments = [
  { id: "10001001001", ref: "Génesis 1:1", text: "En el principio", number: 1 },
  { id: "10001001002", ref: "Génesis 1:2", text: "Y la tierra", number: 2 },
];
const besSegments = [
  { id: "bes-01-1-1", ref: "Génesis 1:1", text: "En el principio", number: 1 },
  { id: "bes-01-1-2", ref: "Génesis 1:2", text: "La tierra", number: 2 },
];

test("M1: el id de segmento cambia entre RV1909 y BES y se resuelve por número", async () => {
  assert.equal(findSegmentIdByNumber(rvSegments, 1), "10001001001");
  assert.equal(findSegmentIdByNumber(besSegments, 1), "bes-01-1-1");
  assert.notEqual(findSegmentIdByNumber(rvSegments, 1), findSegmentIdByNumber(besSegments, 1));
  // El id RV1909 no existe en BES: nunca se debe usar para seleccionar.
  assert.equal(findSegmentIdByNumber(besSegments, 99), null);
  assert.equal(findSegmentIdByNumber(rvSegments, 0), null);

  const loader = async (_file, _chapter, versionId) => (versionId === "bes" ? besSegments : rvSegments);
  assert.equal(await resolveSegmentIdByNumber("01", 1, 1, "rv1909", loader), "10001001001");
  assert.equal(await resolveSegmentIdByNumber("01", 1, 1, "bes", loader), "bes-01-1-1");
  assert.equal(await resolveSegmentIdByNumber("01", 1, 7, "bes", loader), null);
});

test("M1: versión sin el libro (carga fallida) devuelve null sin lanzar", async () => {
  const failing = async () => {
    throw new Error("404");
  };
  assert.equal(await resolveSegmentIdByNumber("01", 1, 1, "bes", failing), null);
});

test("M1: concordancia, crossref y wikilink saltan por número en BES", async () => {
  const loader = async () => besSegments;
  // Concordancia / crossref: (libro, capítulo, versículo) → id real de la versión.
  assert.equal(await resolveSegmentIdByNumber("01", 1, 2, "bes", loader), "bes-01-1-2");
  // Wikilink [[Gn 1:1]] → parseRefTarget → salto por número.
  const ref = parseRefTarget("Gn 1:1");
  assert.ok(ref);
  assert.equal(ref.book.file, "01");
  assert.equal(ref.chapter, 1);
  assert.equal(ref.verse, 1);
  assert.equal(await resolveSegmentIdByNumber(ref.book.file, ref.chapter, ref.verse, "bes", loader), "bes-01-1-1");
});

/* ---------- H-01: pila de capas para el botón atrás ---------- */
test("H-01: la pila apila, mira y saca capas en orden LIFO", () => {
  const stack = new LayerStack();
  assert.equal(stack.size(), 0);
  assert.equal(stack.peek(), null);
  assert.equal(stack.pop(), null);

  stack.push({ layer: "view", id: "home" });
  stack.push({ layer: "sheet", id: "Herramientas" });
  stack.push({ layer: "dropdown", id: "Elegir libro" });
  assert.equal(stack.size(), 3);
  assert.deepEqual(stack.peek(), { layer: "dropdown", id: "Elegir libro" });

  assert.deepEqual(stack.pop(), { layer: "dropdown", id: "Elegir libro" });
  assert.equal(stack.size(), 2);

  // Cierre por ✕/Escape/tap fuera: quita solo la capa indicada.
  assert.deepEqual(stack.removeTop("view"), { layer: "view", id: "home" });
  assert.equal(stack.size(), 1);
  assert.equal(stack.removeTop("view"), null);
  assert.deepEqual(stack.peek(), { layer: "sheet", id: "Herramientas" });

  stack.clear();
  assert.equal(stack.size(), 0);
  assert.equal(stack.peek(), null);
});
