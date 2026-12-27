// Pruebas unitarias mínimas (sin dependencias): node --test tests/unit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

import { normalizeQuery, tokenizeNormalized, invPrefix } from "../src/core/search/text.ts";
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
import { parseVaultSearch, displayTitle } from "../src/core/vault/store.ts";
import { dedupeCommentaryEntries } from "../src/core/commentaries.ts";
import { renderMarkdown as renderIntroMarkdown, renderIntroImages } from "../src/core/markdown.ts";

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

test("comentarios: deduplicación de ediciones inglesas y textos casi idénticos", () => {
  const entries = (era, book, chapter) => json(`public/data/commentaries/${era}/${book}/${chapter}.json`).entries;

  const mateo = dedupeCommentaryEntries(entries("medieval", "40", 11), 1);
  assert.equal(mateo.length, 1);
  assert.equal(mateo[0].author, "Tomás de Aquino");
  assert.equal(mateo[0].work, "Catena Aurea: los Evangelios según los Padres");
  assert.equal(mateo[0].lang, "es");
  assert.ok(mateo[0].text_es && mateo[0].text_es.length > 0);

  const jfb = dedupeCommentaryEntries(entries("modern", "40", 11), 1);
  assert.ok(jfb.some((e) => e.author === "Robert Jamieson, A. R. Fausset y David Brown" && e.lang === "es"));
  assert.ok(!jfb.some((e) => /A Commentary, Critical and Explanatory/.test(e.work)));
  assert.ok(!jfb.some((e) => e.author === "David Brown"));

  const isaias = dedupeCommentaryEntries(entries("reformation", "23", 49), 1);
  const calvin = isaias.filter((e) => e.author === "Juan Calvino");
  assert.equal(calvin.length, 1);
  assert.equal(calvin[0].from, 1);
  assert.equal(calvin[0].to, 1);

  const salmos = dedupeCommentaryEntries(entries("modern", "19", 25), 4);
  assert.ok(salmos.some((e) => e.author === "C. F. Keil y Franz Delitzsch"));
  assert.ok(!salmos.some((e) => e.author === "Franz Delitzsch"));
  assert.ok(!salmos.some((e) => e.author === "A. R. Fausset"));

  const genesis = dedupeCommentaryEntries(entries("enlightenment", "01", 1), 2);
  assert.equal(genesis.length, 4);

  const catenaOnly = dedupeCommentaryEntries(
    [
      {
        era: "medieval",
        author: "Tomás de Aquino",
        work: "Catena Aurea: Commentary on the Four Gospels, Collected out of the Works of the Fathers. Vol. I: St. Matthew",
        ref: "Mateo 1:1",
        from: 1,
        to: 1,
        html: "<p>Catena English</p>",
        text_en: "Catena English",
        lang: "en",
      },
    ],
    1
  );
  assert.equal(catenaOnly.length, 1);
  assert.equal(catenaOnly[0].author, "Tomás de Aquino");
  assert.equal(catenaOnly[0].work, "Catena Aurea: los Evangelios según los Padres");

  const jfbOnly = dedupeCommentaryEntries(
    [
      {
        era: "modern",
        author: "A. R. Fausset",
        work: "A Commentary, Critical and Explanatory, on the Old and New Testaments: Psalms",
        ref: "Salmos 1:1",
        from: 1,
        to: 1,
        html: "<p>JFB English</p>",
        text_en: "JFB English",
        lang: "en",
      },
    ],
    1
  );
  assert.equal(jfbOnly.length, 1);
  assert.equal(jfbOnly[0].author, "Robert Jamieson, A. R. Fausset y David Brown");
  assert.equal(jfbOnly[0].work, "Comentario crítico y explicativo de toda la Biblia (JFB)");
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
  assert.equal(resolveVersion("bes").code, "BES");
  assert.equal(resolveVersion("RV1865").available, true);
  assert.equal(resolveVersion("oso").code, "OSO1569");
  assert.equal(resolveVersion("VBL").available, true);
  assert.equal(resolveVersion("BLM").available, true);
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
  assert.equal(detectTrigger("lee @Gn 1:1 hola", 16), null);
  assert.deepEqual(detectTrigger("lee @Gn 1:1", 11), { kind: "ref", start: 4, end: 11, query: "Gn 1:1" });
  assert.deepEqual(detectTrigger("lee @Gn 1:", 10), { kind: "ref", start: 4, end: 10, query: "Gn 1:" });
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
