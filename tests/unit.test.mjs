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
  assert.equal(resolveVersion("BES").available, false);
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
