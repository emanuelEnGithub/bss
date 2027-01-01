// Smoke HTTP sobre el build de producción servido con `npm run preview`.
// Uso: npm run preview (en otra terminal) y luego: node tests/smoke-http.mjs
// Variable opcional SMOKE_BASE (por defecto http://localhost:3002).
import assert from "node:assert/strict";

const BASE = (process.env.SMOKE_BASE || "http://localhost:3002").replace(/\/$/, "");
const results = [];
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    results.push(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    results.push(`FAIL ${name}: ${err.message}`);
  }
}

async function getText(path) {
  const res = await fetch(BASE + path);
  assert.equal(res.status, 200, `${path} → HTTP ${res.status}`);
  return res.text();
}

async function getJson(path) {
  return JSON.parse(await getText(path));
}

await check("app carga (HTML con título y marca BSS)", async () => {
  const html = await getText("/");
  assert.match(html, /<title>BSS — Bible Studio Suite<\/title>/);
  assert.match(html, /aria-label="BSS">BSS</);
  assert.match(html, /\/assets\/index-.*\.js/);
});

await check("fuentes y @font-face (Akira, DM Sans, Instrument Serif)", async () => {
  for (const font of [
    "/fonts/AkiraExpanded-Bold.ttf",
    "/fonts/DMSans-Variable.woff2",
    "/fonts/InstrumentSerif-Regular.woff2",
  ]) {
    const res = await fetch(BASE + font);
    assert.equal(res.status, 200, `${font} → HTTP ${res.status}`);
  }
  const css = await getText((await getText("/")).match(/\/assets\/index-[^"]+\.css/)[0]);
  assert.match(css, /@font-face/);
  assert.match(css, /Akira Expanded/);
  assert.match(css, /DM Sans/);
  assert.match(css, /Instrument Serif/);
  assert.match(css, /font-display:\s*swap/);
});

await check("iconos: sprite de Material Symbols y licencia servidos", async () => {
  const sprite = await getText("/icons/material-symbols.svg");
  assert.match(sprite, /<symbol id="ms-search"/);
  assert.match(sprite, /<symbol id="ms-notes"/);
  const license = await getText("/icons/LICENSE-APACHE-2.0.txt");
  assert.match(license, /Apache License/);
});

await check("Lectura: Génesis 1 con 31 versículos", async () => {
  const segs = await getJson("/data/rv1909/spa/chapters/01_1.json");
  assert.equal(segs.length, 31);
  assert.equal(segs[0].ref, "Génesis 1:1");
});

await check("extremos: Apocalipsis 22 con 21 versículos", async () => {
  const segs = await getJson("/data/rv1909/spa/chapters/66_22.json");
  assert.equal(segs.length, 21);
});

await check("Interlineal Génesis 1:5 con tokens y glosa ES", async () => {
  const data = await getJson("/data/interlinear/01_1.json");
  const v5 = data.find((x) => x[0] === 5);
  assert.ok(v5 && v5[1].length > 0);
  const glosses = await getJson("/data/strongs/es/glosses_es.json");
  assert.equal(glosses.H0430, "seres celestiales");
  assert.equal(glosses.G2980, "hablar");
});

await check("Strong en español H0430 y G2980", async () => {
  const h0 = await getJson("/data/strongs/es/shards/H0.json");
  const g2 = await getJson("/data/strongs/es/shards/G2.json");
  assert.ok(h0.H0430?.definition);
  assert.equal(g2.G2980?.lemma, "λαλέω");
});

await check("concordancia responde", async () => {
  const c = await getJson("/data/strongs/es/concordance.json");
  assert.ok(c.H0430G.includes("01_1:1"));
  assert.ok(c.G2980.length > 0);
});

await check("concordancia Strong V2: manifiesto y shards con glosa ES", async () => {
  const manifest = await getJson("/data/strongs/concordance/manifest.json");
  assert.ok(manifest.shards.H04 && manifest.shards.G29);
  const h04 = await getJson("/data/strongs/concordance/H04.json");
  assert.deepEqual(h04.H0430G[0], ["01_1:1", "seres celestiales"]);
  const g29 = await getJson("/data/strongs/concordance/G29.json");
  assert.ok(g29.G2980.some((e) => e[0] === "46_13:1" && e[1] === "hablar"));
});

await check("comentarios Génesis 1:2 en español", async () => {
  const idx = await getJson("/data/commentaries/index.json");
  assert.ok(idx.eras.length >= 5);
  const file = await getJson("/data/commentaries/enlightenment/01/1.json");
  const hits = (file.entries || file).filter((e) => e.from <= 2 && 2 <= e.to);
  assert.ok(hits.length > 0 && hits.every((e) => e.text_es));
});

await check("comentarios Génesis 1:1: Hexaemeron agrupable, Clarke completo y Reforma vacía en 1:10", async () => {
  const pat = await getJson("/data/commentaries/patristic/01/1.json");
  const hexa = pat.entries.filter((e) => e.from <= 1 && 1 <= e.to && /^The Hexaemeron/.test(e.work));
  assert.equal(hexa.length, 3);
  assert.equal(new Set(hexa.map((e) => `${e.author}|${e.work}|${e.ref}`)).size, 1);
  const enl = await getJson("/data/commentaries/enlightenment/01/1.json");
  const clarke = enl.entries.find((e) => e.author === "Adam Clarke" && e.ref === "Génesis 1:1");
  assert.ok(clarke && (clarke.text_en || "").length > 15000);
  const ref = await getJson("/data/commentaries/reformation/01/1.json");
  assert.ok(ref.entries.length > 0, "el capítulo tiene archivo de Reforma");
  assert.equal(ref.entries.filter((e) => e.from <= 10 && 10 <= e.to).length, 0, "1:10 sin entradas de Reforma");
});

await check("comentarios UI: build con bloques agrupados, autor H2 y traducción por bloque", async () => {
  const html = await getText("/");
  const js = await getText(html.match(/\/assets\/index-[^"]+\.js/)[0]);
  const css = await getText(html.match(/\/assets\/index-[^"]+\.css/)[0]);
  assert.match(js, /comm-work-group/);
  assert.match(js, /comm-author-name/);
  assert.match(js, /Fragmento /);
  assert.match(js, /Traducir todo el bloque/);
  assert.match(css, /\.comm-work-group/);
  assert.match(css, /\.comm-fragment-subtitle/);
});

await check("Inicio limpio: sin «Más herramientas», recomendaciones IA ni «Próximamente»", async () => {
  const html = await getText("/");
  const js = await getText(html.match(/\/assets\/index-[^"]+\.js/)[0]);
  for (const removed of [
    "Más herramientas",
    "Textos recomendados con IA",
    "Chat IA",
    "Próximamente",
    "home-secondary",
    "home-plan-section",
    "home-tools-btn",
    "home-chat-btn",
  ]) {
    assert.ok(!html.includes(removed), `index.html no debe incluir ${removed}`);
  }
  assert.ok(!js.includes("Textos recomendados con IA"), "sin recomendaciones IA en el bundle");
  assert.ok(!js.includes("chat-input"), "sin formulario de chat simulado");
  assert.match(js, /Traducción automática no revisada/);
});

await check("referencias cruzadas Génesis 1:1 y Juan 3:16", async () => {
  const gen = await getJson("/data/crossrefs/01_1.json");
  const jn = await getJson("/data/crossrefs/43_3.json");
  assert.ok(Array.isArray(gen["1"]) && gen["1"].length > 0);
  assert.ok(Array.isArray(jn["16"]) && jn["16"].length > 0);
  assert.ok(gen["1"].every((r) => r.label && r.bookFile && r.chapter && r.verse));
});

await check("introducciones de los 66 libros con imágenes locales", async () => {
  const intros = await getJson("/data/intros/books.json");
  assert.equal(Object.keys(intros).length, 66);
  assert.ok(intros["01"].extract.length > 100 && intros["43"].extract.length > 100);
  assert.equal(intros["01"].license, "CC BY-SA 4.0");
  assert.ok(intros["01"].markdown.startsWith("# Introducción al Génesis\n"));
  assert.match(intros["01"].markdown, /^## /m);
  assert.ok(intros["01"].markdown.length > 20000);
  for (const file of ["01", "02", "19", "40", "43", "66"]) {
    assert.ok(intros[file].images.length >= 2, `${file} sin imágenes`);
    for (const img of intros[file].images) {
      const res = await fetch(BASE + img.src);
      assert.equal(res.status, 200, `${img.src} → HTTP ${res.status}`);
      assert.match(res.headers.get("content-type") || "", /^image\//);
    }
  }
});

await check("buscador: índice invertido «crio» = 30 resultados y worker", async () => {
  const bucket = await getJson("/data/rv1909/search/inv/cr.json");
  const ids = new Set();
  for (const key of Object.keys(bucket)) if (key.startsWith("crio")) for (const id of bucket[key]) ids.add(id);
  assert.equal(ids.size, 30);
  const js = await getText((await getText("/")).match(/\/assets\/index-[^"]+\.js/)[0]);
  assert.match(js, /search\.worker-/);
  const worker = js.match(/search\.worker-[A-Za-z0-9_-]+\.js/)[0];
  assert.equal((await fetch(`${BASE}/assets/${worker}`)).status, 200);
});

for (const line of results) console.log(line);
console.log(`\n${results.length - failed}/${results.length} PASS`);
process.exit(failed ? 1 : 0);
