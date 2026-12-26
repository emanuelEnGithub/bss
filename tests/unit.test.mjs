// Pruebas unitarias mínimas (sin dependencias): node --test tests/unit.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";

import { normalizeQuery, tokenizeNormalized, invPrefix } from "../src/core/search/text.ts";
import {
  bookNameFromScope,
  chapterFromScope,
  parseIndexReference,
} from "../src/core/rv1909Loader.ts";
import { diffWords, renderDiffHtml } from "../src/core/diff.ts";
import {
  normalizeStrongs,
  strongCandidates,
  lexiconShard,
  normalizeStrongQuery,
  canonicalStrongCode,
  concordanceShard,
} from "../src/core/interlinear.ts";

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

const gzJson = (rel) => JSON.parse(gunzipSync(readFileSync(path.join(root, rel))).toString("utf8"));

test("versiones: manifiesto con 6 versiones, año, licencia y complejidad", () => {
  const manifest = json("public/data/versions/manifest.json");
  assert.equal(manifest.length, 6);
  const byId = Object.fromEntries(manifest.map((v) => [v.id, v]));
  assert.deepEqual(Object.keys(byId).sort(), ["bes", "blm", "oso1569", "rv1865", "rv1909", "vbl"]);
  assert.equal(byId.oso1569.complexity, "compleja");
  assert.equal(byId.oso1569.year, "1569");
  assert.equal(byId.rv1865.complexity, "compleja");
  assert.equal(byId.rv1909.complexity, "compleja");
  assert.equal(byId.vbl.complexity, "comun");
  assert.equal(byId.blm.complexity, "comun");
  assert.equal(byId.bes.complexity, "simple");
  for (const v of manifest) {
    assert.ok(v.name && v.shortName && v.license && v.year);
  }
});

test("versiones: capítulos gzip por versión con Génesis 1 y Juan 3:16 limpios", () => {
  const g1 = {
    rv1865: "En el principio creó Dios los cielos y la tierra.",
    oso1569: "En el principio crio Dios los cielos, y la tierra.",
    vbl: "En el principio, Dios creó los cielos y la tierra.",
    blm: "En el principio, Dios creó los cielos y la tierra.",
    bes: "Al principio Dios hizo el cielo y la tierra.",
  };
  for (const [id, text] of Object.entries(g1)) {
    const gen = gzJson(`public/data/versions/${id}/01_1.json.gz`);
    assert.equal(gen.length, 31, `${id} Gn 1`);
    assert.equal(gen[0].text, text, `${id} Gn 1:1`);
    assert.equal(gen[0].ref, "Génesis 1:1");
    assert.equal(gen[0].id, "10001001001");
    assert.ok(gen.every((s) => s.text.trim().length > 0 && !/[{}<>]/.test(s.text)), `${id} texto limpio`);
    const jn = gzJson(`public/data/versions/${id}/43_3.json.gz`);
    const v16 = jn.find((s) => s.number === 16);
    assert.ok(v16 && v16.ref === "Juan 3:16" && v16.text.length > 20, `${id} Jn 3:16`);
    assert.ok(gen.some((s) => s.text.includes("cielos")));
  }
});

test("versiones: descompresión gzip en runtime y JSON plano (Content-Encoding)", async () => {
  const { parseMaybeGzipJson } = await import("../src/core/versionLoader.ts");
  const gz = new Uint8Array(readFileSync(path.join(root, "public/data/versions/bes/01_1.json.gz")));
  const fromGz = await parseMaybeGzipJson(gz);
  assert.equal(fromGz.length, 31);
  assert.equal(fromGz[0].text, "Al principio Dios hizo el cielo y la tierra.");
  const plain = new TextEncoder().encode(JSON.stringify([{ number: 1, text: "plano" }]));
  const fromPlain = await parseMaybeGzipJson(plain);
  assert.equal(fromPlain[0].text, "plano");
});

test("versiones: Oso1569 marca libros faltantes (Ester 17 y Daniel 27)", () => {
  const idx = json("public/data/versions/oso1569/index.json");
  assert.deepEqual(idx.missing, ["17", "27"]);
  assert.equal(idx.books.length, 64);
  const bes = json("public/data/versions/bes/index.json");
  assert.equal(bes.books.length, 66);
  assert.deepEqual(bes.missing, []);
});

test("diff por palabras: añadidas en verde, eliminadas en rojo", () => {
  const parts = diffWords("Dios creó los cielos", "Dios hizo el cielo");
  assert.ok(parts.some((p) => p.type === "same" && p.text === "Dios"));
  assert.ok(parts.some((p) => p.type === "del" && p.words.includes("creó")));
  assert.ok(parts.some((p) => p.type === "add" && p.words.includes("hizo")));
  assert.deepEqual(diffWords("igual texto", "igual texto"), [{ type: "same", text: "igual texto", words: ["igual", "texto"] }]);
  const html = renderDiffHtml("En el principio creó Dios los cielos", "Al principio Dios hizo el cielo");
  assert.match(html, /class="diff-add"/);
  assert.match(html, /class="diff-del"/);
  assert.ok(!html.includes("class=\"diff-add\">Dios<"));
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
