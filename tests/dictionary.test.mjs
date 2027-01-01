// Pruebas del Diccionario bíblico Aquifer (español, offline): datos, seguridad,
// remisiones, referencias, búsqueda y contrato de integración UI.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import {
  isSingleWordSelection,
  normalizeDictionaryText,
  scoreDictionaryEntry,
  searchDictionary,
  SCORES,
} from "../src/core/dictionarySearch.ts";
import { parseArticleRef, validateArticleRef } from "../src/core/dictionary.ts";

const root = process.cwd();
const dataDir = path.join(root, "public/data/dictionary-aquifer");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const json = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));

const manifest = json("public/data/dictionary-aquifer/manifest.json");
const searchIndex = json("public/data/dictionary-aquifer/search-index.json");
const shardNames = readdirSync(path.join(dataDir, "articles")).filter((f) => f.endsWith(".json"));
const articles = new Map();
for (const shard of shardNames) {
  const map = JSON.parse(readFileSync(path.join(dataDir, "articles", shard), "utf8"));
  for (const [id, article] of Object.entries(map)) articles.set(id, article);
}

test("diccionario: corpus español importado con inventario íntegro", () => {
  assert.equal(articles.size, 5886);
  assert.equal(manifest.stats.entries, 5886);
  assert.equal(manifest.stats.uniqueIds, 5886);
  assert.equal(searchIndex.length, 5886 - manifest.stats.duplicateEntries);
  assert.ok(manifest.stats.uniqueCanonicalTitles >= 5600);
  assert.ok(manifest.stats.words >= 1_600_000);
  assert.ok(manifest.stats.chars >= 9_200_000);
  assert.equal(manifest.stats.references.total, 44523);
  assert.equal(manifest.stats.links.total, 5285);
  assert.equal(manifest.stats.titlesWithoutH1, 3);
  assert.ok(manifest.stats.titleMismatches >= 200);
  assert.equal(manifest.stats.explicitCorrections, 10);
  assert.equal(manifest.stats.englishTitleCorrections, 40);
  for (const [id, article] of articles) {
    assert.equal(article.id, id, "el id del artículo coincide con la clave");
    assert.equal(article.source.language, "spa", `artículo ${id} debe ser español`);
    assert.ok(article.title && article.title.trim().length > 0, `artículo ${id} sin título`);
    assert.ok(!/<h1/i.test(article.title), `título con HTML en ${id}`);
    assert.ok(Array.isArray(article.aliases));
    assert.ok(["complete", "brief", "pure-remission", "bridge"].includes(article.type));
  }
  // Los 3 artículos sin H1 tienen título controlado, nunca vacío.
  const noH1 = [...articles.values()].filter((a) => !a.h1);
  assert.equal(noH1.length, 3);
  for (const a of noH1) assert.ok(a.title.length > 0);
});

test("diccionario: títulos, alias y correcciones explícitas verificadas", () => {
  const correctionIds = new Set(manifest.titleCorrections.filter((c) => c.source === "manual-correction").map((c) => c.id));
  for (const id of ["724626", "840782", "827336", "827047", "840643", "817514", "844453", "840904", "842773", "658306"]) {
    assert.ok(correctionIds.has(id), `falta corrección explícita de ${id}`);
    const a = articles.get(id);
    assert.ok(a.originalTitle && a.aliases.includes(a.originalTitle), `se conserva el título original de ${id}`);
    assert.ok(a.titleReason, `se conserva el motivo de la corrección de ${id}`);
  }
  assert.equal(articles.get("724626").title, "Blancas");
  assert.equal(articles.get("724626").originalTitle, "Ácaro");
  assert.equal(articles.get("658306").title, "Pecado");
  assert.equal(articles.get("658306").originalTitle, "Without");
  assert.equal(articles.get("145204").title, "Vara de Aarón");
  assert.ok(articles.get("145204").aliases.includes("Aaron’s Rod"));
  assert.ok(articles.get("840782").aliases.includes("Aser (Lugar)"));
  assert.ok(manifest.stats.totalAliases > 500);
});

test("diccionario: duplicados exactos no se duplican en el índice de búsqueda", () => {
  assert.equal(manifest.duplicateGroups.length, 2);
  assert.equal(manifest.stats.duplicateEntries, 2);
  for (const group of manifest.duplicateGroups) {
    const primary = articles.get(group.primary);
    assert.ok(primary);
    assert.ok(!searchIndex.some((e) => e.id === group.primary && articles.get(group.primary)?.duplicateOf));
    for (const dupId of group.duplicates) {
      const dup = articles.get(dupId);
      assert.ok(dup, "el duplicado se conserva para no romper relaciones");
      assert.equal(dup.duplicateOf, group.primary);
      assert.equal(dup.content.trim(), primary.content.trim());
      assert.ok(!searchIndex.some((e) => e.id === dupId), "el duplicado no compite en búsqueda");
    }
  }
});

test("diccionario: remisiones, ciclos y destinos rotos quedan identificados y tratados", () => {
  const pure = [...articles.values()].filter((a) => a.type === "pure-remission");
  const bridge = [...articles.values()].filter((a) => a.type === "bridge");
  assert.ok(pure.length > 0 && bridge.length > 0);
  assert.equal(manifest.stats.links.broken, 22);
  assert.equal(manifest.brokenLinks.length, 22);
  assert.equal(manifest.stats.brokenLinkUniqueTargets, 19);
  assert.ok(manifest.cycles.length > 0, "los ciclos del grafo se documentan");
  assert.equal(manifest.stats.cycleSccsAll, manifest.cycles.length);
  for (const b of manifest.brokenLinks) {
    const source = articles.get(b.sourceId);
    assert.ok(source);
    assert.ok(source.brokenTargets.includes(b.targetId));
    assert.match(source.content, /class="dict-missing-link"/, "el enlace roto conserva el texto sin enlace");
  }
  const cyclic = [...articles.values()].filter((a) => a.cycle && a.cycle.length > 1);
  assert.ok(cyclic.length > 0);
  for (const a of cyclic.slice(0, 10)) assert.ok(a.cycle.includes(a.id));
  // Las remisiones conservan su texto original ("Ver...").
  for (const a of pure.slice(0, 20)) {
    const text = a.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    assert.match(text, /^Ver\b/i);
  }
});

test("diccionario: referencias bíblicas estructuradas BBCCCVVV válidas y navegables", () => {
  assert.equal(manifest.stats.references.total, 44523);
  assert.equal(manifest.stats.references.valid, 44505);
  assert.equal(manifest.stats.references.invalid, 18);
  assert.ok(manifest.bibleBooks["01"].name === "Génesis");
  const sample = parseArticleRef("01001001", manifest.bibleBooks);
  assert.equal(sample.valid, true);
  assert.equal(sample.start.file, "01");
  assert.equal(sample.start.chapter, 1);
  assert.equal(sample.start.verse, 1);
  assert.equal(sample.label, "Génesis 1:1");
  const range = parseArticleRef("45016009-45016012", manifest.bibleBooks);
  assert.equal(range.valid, true);
  assert.equal(range.label, "Romanos 16:9–12");
  assert.equal(validateArticleRef({ book: 68, chapter: 1, verse: 1 }, manifest.bibleBooks).reason, "outside-66-books");
  // Las referencias inline se convierten en botones con destino o marca de no disponible.
  let brefButtons = 0;
  let unavailable = 0;
  for (const a of articles.values()) {
    brefButtons += (a.content.match(/class="dict-bref"/g) || []).length;
    unavailable += (a.content.match(/class="dict-ref-unavailable"/g) || []).length;
  }
  assert.ok(brefButtons > 44_000);
  assert.equal(unavailable, 18);
  // Todas las referencias compactas se pueden resolver con el manifiesto.
  for (const a of articles.values()) {
    for (const raw of a.refs || []) assert.ok(parseArticleRef(raw, manifest.bibleBooks), `referencia inválida ${raw} en ${a.id}`);
  }
});

test("diccionario: HTML saneado sin scripts, eventos ni etiquetas inseguras", () => {
  const badPatterns = [
    /<script\b/i,
    /<style\b/i,
    /<iframe\b/i,
    /<object\b/i,
    /<embed\b/i,
    /<svg\b/i,
    /\son[a-z]+\s*=/i,
    /javascript:/i,
    /<data\b/i,
    /data-start-ref=/i,
    /data-content-id=/i,
  ];
  for (const a of articles.values()) {
    for (const re of badPatterns) assert.ok(!re.test(a.content), `contenido inseguro ${re} en ${a.id}`);
    for (const m of a.content.matchAll(/<a\b[^>]*href="([^"]*)"/gi)) {
      assert.match(m[1], /^(https?:|mailto:|\/)/i, `href no permitido en ${a.id}`);
    }
    assert.ok(!/<a\b(?![^>]*rel="noopener noreferrer")/i.test(a.content), `enlace externo sin rel seguro en ${a.id}`);
  }
  assert.equal(manifest.attribution.license.shortName, "CC BY-SA 4.0");
  assert.match(manifest.attribution.adaptation, /Tyndale House Publishers/);
  assert.match(manifest.attribution.copyright, /Mission Mutual/);
  assert.match(manifest.attribution.sourceRepository, /AquiferOpenBibleDictionary/);
  assert.ok(manifest.attribution.modifications.length >= 5);
});

test("búsqueda: 41 consultas de referencia con top-1 y top-5 verificados", () => {
  const cases = [
    ["gracia", "Gracia"],
    ["justificación", "Justificación, Justificado"],
    ["pacto", "Pacto"],
    ["salvación", "Salvación"],
    ["fariseo", "Fariseos"],
    ["Jerusalén", "Jerusalén"],
    ["Abraham", "Abraham"],
    ["Espíritu Santo", "Espíritu santo"],
    ["bautismo", "Bautismo"],
    ["resurrección", "Resurrección"],
    ["santificación", "Santificación"],
    ["Reino de Dios", "Reino de Dios, Reino de los Cielos"],
    ["Mesías", "Mesías"],
    ["pecado", "Pecado"],
    ["alianza", "Alianza"],
    ["justificación por la fe", "Justificación, Justificado"],
    ["justificacion", "Justificación, Justificado"],
    ["jerusalen", "Jerusalén"],
    ["espiritu santo", "Espíritu santo"],
    ["mesias", "Mesías"],
    ["salvacion", "Salvación"],
    ["pactos", "Pacto"],
    ["pecados", "Pecado"],
    ["fariseos", "Fariseos"],
    ["santificacion", "Santificación"],
    ["resurreccion", "Resurrección"],
    ["creacion", "Creación"],
    ["angel", "Ángel"],
    ["angeles", "Ángel"],
    ["moises", "Moisés"],
    ["jesus", "Jesús"],
    ["david", "David"],
    ["pablo", "Pablo, el Apóstol"],
    ["iglesia", "Iglesia"],
    ["oracion", "Oración"],
    ["diezmo", "Diezmo"],
    ["sabado", "Sábado"],
    ["templo", "Templo"],
    ["apocalipsis", "Apocalipsis"],
    ["evangelio", "Evangelio"],
    ["xyzzy", null],
  ];
  assert.equal(cases.length, 41);
  let top1 = 0;
  let top5 = 0;
  for (const [query, expected] of cases) {
    const results = searchDictionary(searchIndex, query, { limit: 5 });
    if (expected === null) {
      assert.equal(results.length, 0, `«${query}» no debe devolver resultados`);
      top1 += 1;
      top5 += 1;
      continue;
    }
    assert.ok(results.length > 0, `«${query}» sin resultados`);
    if (results[0].title === expected) top1 += 1;
    if (results.slice(0, 5).some((r) => r.title === expected)) top5 += 1;
    assert.equal(results[0].title, expected, `top-1 de «${query}»: ${results.map((r) => r.title).join(" | ")}`);
    assert.ok(results.slice(0, 5).some((r) => r.title === expected));
  }
  assert.equal(top1, 41);
  assert.equal(top5, 41);
});

test("búsqueda: tildes, mayúsculas, plurales, alias, compuestos, ambiguos e inexistentes", () => {
  assert.equal(searchDictionary(searchIndex, "JERUSALEN")[0].title, "Jerusalén");
  assert.equal(searchDictionary(searchIndex, "Espiritu  Santo")[0].title, "Espíritu santo");
  assert.equal(searchDictionary(searchIndex, "pactos")[0].title, "Pacto");
  assert.equal(searchDictionary(searchIndex, "pecados")[0].title, "Pecado");
  assert.equal(searchDictionary(searchIndex, "angeles")[0].title, "Ángel");
  // Alias exacto y normalizado conducen a la entrada útil.
  assert.equal(searchDictionary(searchIndex, "Aaron’s Rod")[0].title, "Vara de Aarón");
  assert.equal(searchDictionary(searchIndex, "Vara de Aarón")[0].title, "Vara de Aarón");
  assert.equal(searchDictionary(searchIndex, "Without")[0].title, "Pecado");
  assert.equal(searchDictionary(searchIndex, "Ácaro")[0].title, "Blancas");
  assert.equal(searchDictionary(searchIndex, "Cuedes")[0].title, "Cedes");
  // Compuestos.
  assert.equal(searchDictionary(searchIndex, "reino de dios")[0].title, "Reino de Dios, Reino de los Cielos");
  assert.equal(searchDictionary(searchIndex, "dia de la expiacion")[0].title, "Día de la Expiación");
  // Ambiguos: varias coincidencias, con la entrada exacta primero.
  const abraham = searchDictionary(searchIndex, "abraham");
  assert.ok(abraham.length > 2);
  assert.equal(abraham[0].title, "Abraham");
  const david = searchDictionary(searchIndex, "david");
  assert.ok(david.length > 2);
  assert.equal(david[0].title, "David");
  // Inexistentes / falsos positivos.
  assert.equal(searchDictionary(searchIndex, "zzzzqqqq").length, 0);
  assert.equal(searchDictionary(searchIndex, "fe")[0].title, "Fe");
  assert.ok(!searchDictionary(searchIndex, "fe").some((r) => r.title === "Afec"), "sin falsos positivos por subcadena de 2 letras");
});

test("búsqueda: equivalencia con casos extra (exacto, alias, plural, parcial, sin resultados)", () => {
  const cases = [
    ["Vara de Aarón", "Vara de Aarón", "title-exact"],
    ["Aaron’s Rod", "Vara de Aarón", "alias-exact"],
    ["Cuedes", "Cedes", "alias-exact"],
    ["Without", "Pecado", "alias-exact"],
    ["JERUSALEN", "Jerusalén", "title-normalized"],
    ["Espiritu  Santo", "Espíritu santo", "title-normalized"],
    ["dia de la expiacion", "Día de la Expiación", "title-normalized"],
    ["pactos", "Pacto", "tokens"],
    ["pecados", "Pecado", "tokens"],
    ["angeles", "Ángel", "tokens"],
    ["justificados", "Justificación, Justificado", "tokens"],
    ["reino de dios", "Reino de Dios, Reino de los Cielos", "tokens"],
    ["gra", "Gracia", "partial"],
    ["rac", "Raca", "partial"],
  ];
  for (const [query, title, matchedBy] of cases) {
    const results = searchDictionary(searchIndex, query);
    assert.ok(results.length > 0, `«${query}» sin resultados`);
    assert.equal(results[0].title, title, `top-1 de «${query}»`);
    assert.equal(results[0].matchedBy, matchedBy, `matchedBy de «${query}»`);
  }
  assert.ok(
    searchDictionary(searchIndex, "rac").some((r) => r.title === "Gracia"),
    "la coincidencia parcial dentro de una palabra encuentra Gracia"
  );
  for (const query of ["", "   ", "---", "xyzzy", "zzzzqqqq"]) {
    assert.deepEqual(searchDictionary(searchIndex, query), [], `«${query}» debe quedar vacía`);
  }
  // La caché por índice no altera resultados entre llamadas ni con una copia del array.
  const first = searchDictionary(searchIndex, "gracia");
  const second = searchDictionary(searchIndex, "gracia");
  const copy = searchDictionary(JSON.parse(JSON.stringify(searchIndex)), "gracia");
  assert.deepEqual(second, first);
  assert.deepEqual(copy, first);
  // Índice sintético con entradas incompletas: la búsqueda indexada coincide con el recorrido completo.
  const synthetic = [
    { id: "1", t: "Gracia", nt: "gracia", ty: "complete" },
    { id: "2", t: "Sin NT", ty: "brief" },
    { id: "3", t: "Alias sin NA", ty: "complete", a: ["Ácaro", "Cruces"] },
    { id: "4", t: "NA vacío", nt: "na vacio", ty: "complete", a: ["Uno"], na: [] },
    { id: "5", t: "Remisión", nt: "remision", ty: "pure-remission", tg: "1", a: ["Ver gracia"], na: ["ver gracia"] },
    { id: "6", t: "Cruz", nt: "cruz", ty: "complete", a: ["Cruces"], na: ["cruces"] },
    { id: "7", t: "Plurales", nt: "plurales", ty: "bridge" },
  ];
  const reference = (query) => {
    const q = String(query ?? "").trim();
    if (!q) return [];
    const qNorm = normalizeDictionaryText(q);
    return synthetic
      .map((entry) => {
        const scored = scoreDictionaryEntry(entry, q);
        if (!scored || scored.score <= 0) return null;
        return { id: entry.id, title: entry.t, type: entry.ty, score: scored.score, matchedBy: scored.matchedBy, target: scored.target };
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const aStarts = normalizeDictionaryText(a.title).startsWith(qNorm) ? 1 : 0;
        const bStarts = normalizeDictionaryText(b.title).startsWith(qNorm) ? 1 : 0;
        if (bStarts !== aStarts) return bStarts - aStarts;
        return a.title.localeCompare(b.title, "es", { sensitivity: "base" });
      });
  };
  for (const query of ["gracia", "gracias", "sin", "sin nt", "acaro", "Ácaro", "cruces", "cruz", "uno", "ver gracia", "plural", "plurale", "remision", "na", "vac", "xyz", ""]) {
    assert.deepEqual(searchDictionary(synthetic, query), reference(query), `equivalencia en «${query}»`);
  }
});

test("búsqueda: puntuaciones y remisiones no compiten contra su destino", () => {
  const make = (over) => ({ id: "1", t: "Gracia", nt: "gracia", ty: "complete", ...over });
  const target = make({ id: "t", t: "Ungir", nt: "ungir", a: ["Ungir"], na: ["ungir"], ty: "complete" });
  const remission = make({
    id: "r",
    t: "Aceite de unción",
    nt: "aceite de uncion",
    a: ["Aceite de unción"],
    na: ["aceite de uncion"],
    ty: "pure-remission",
    tg: "t",
  });
  assert.equal(scoreDictionaryEntry(target, "Ungir").score, SCORES.canonicalExact);
  assert.ok(scoreDictionaryEntry(remission, "Aceite de unción").score < SCORES.canonicalExact, "remisión penalizada");
  assert.equal(scoreDictionaryEntry(make({ ty: "complete" }), "gracia").matchedBy, "title-exact");
  assert.equal(scoreDictionaryEntry(make({ t: "Jerusalén", nt: "jerusalen" }), "jerusalen").matchedBy, "title-normalized");
  assert.equal(
    scoreDictionaryEntry(make({ t: "Otra", nt: "otra", a: ["Alias"], na: ["alias"], ty: "complete" }), "Alias").matchedBy,
    "alias-exact"
  );
  assert.equal(
    scoreDictionaryEntry(make({ t: "Otra", nt: "otra", a: ["Ácaro"], na: ["acaro"], ty: "complete" }), "acaro").matchedBy,
    "alias-normalized"
  );
});

test("selección de una sola palabra: solo activa el diccionario con una palabra", () => {
  assert.equal(isSingleWordSelection("gracia"), true);
  assert.equal(isSingleWordSelection("  Espíritu  "), true);
  assert.equal(isSingleWordSelection("justificación"), true);
  assert.equal(isSingleWordSelection("Espíritu Santo"), false);
  assert.equal(isSingleWordSelection("justificación por la fe"), false);
  assert.equal(isSingleWordSelection("dos palabras"), false);
  assert.equal(isSingleWordSelection("versículo 1"), false);
  assert.equal(isSingleWordSelection(""), false);
  assert.equal(isSingleWordSelection("palabra."), false);
});

test("integración UI: Recursos → Diccionario bíblico y acción contextual del lector", () => {
  const modules = read("src/app/modules.ts");
  assert.match(modules, /features\/dictionary\/index\.ts/);
  assert.match(modules, /registerDictionary\(\)/);
  const feature = read("src/features/dictionary/index.ts");
  assert.match(feature, /registerAction\("dictionary:lookupWord"/);
  assert.doesNotMatch(feature, /data-drawer-nav/, "el diccionario ya no se inyecta en el drawer");
  assert.doesNotMatch(feature, /injectDrawerEntry/);
  assert.match(feature, /Diccionario bíblico/);
  assert.match(feature, /loadDictionaryArticle/);
  assert.match(feature, /reading:open/);
  assert.match(feature, /Atribución y licencia/);
  assert.match(feature, /CC BY-SA 4\.0|license\.name/);
  const html = read("index.html");
  assert.match(html, /Navegación principal/);
  assert.match(html, /Herramientas/);
  assert.match(html, /data-drawer-nav="notas"/);
  assert.doesNotMatch(html, /data-drawer-nav="diccionario"/, "el drawer no muestra Diccionario");
  const drawer = read("src/ui/drawer.ts");
  assert.match(drawer, /to === "notas"[\s\S]*?vault:open/);
  assert.doesNotMatch(drawer, /diccionario/);
  const appCss = read("src/styles/app.css");
  assert.match(appCss, /\.drawer-section-label/);
  const highlights = read("src/features/highlights/index.ts");
  assert.match(highlights, /data-hl="dictionary"/);
  assert.match(highlights, /isSingleWordSelection\(selectedText\(selection\)\)/);
  assert.match(highlights, /hasAction\("dictionary:lookupWord"\)/);
  // No abre el diccionario al seleccionar: solo dentro de la acción pulsada.
  const actionIdx = highlights.indexOf('if (action === "dictionary")');
  assert.ok(actionIdx >= 0);
  const beforeAction = highlights.slice(0, actionIdx);
  assert.ok(!/dictionary:lookupWord/.test(beforeAction), "no debe lanzar la consulta fuera de la acción contextual");
  const css = read("src/features/dictionary/styles.css");
  assert.match(css, /\.view-diccionario/);
  assert.match(css, /\.dict-bref/);
});

test("rendimiento: carga del índice y 41 búsquedas locales rápidas y offline", () => {
  const started = performance.now();
  const parsed = JSON.parse(read("public/data/dictionary-aquifer/search-index.json"));
  const parseMs = performance.now() - started;
  const queries = ["gracia", "justificación", "pacto", "salvación", "fariseo", "Jerusalén", "Abraham", "Espíritu Santo", "bautismo", "resurrección", "santificación", "Reino de Dios", "Mesías", "pecado", "alianza", "justificación por la fe", "justificacion", "jerusalen", "espiritu santo", "mesias", "salvacion", "pactos", "pecados", "fariseos", "santificacion", "resurreccion", "creacion", "angel", "angeles", "moises", "jesus", "david", "pablo", "iglesia", "oracion", "diezmo", "sabado", "templo", "apocalipsis", "evangelio", "xyzzy"];
  const t0 = performance.now();
  for (const q of queries) searchDictionary(parsed, q, { limit: 50 });
  const searchMs = performance.now() - t0;
  assert.equal(queries.length, 41);
  assert.equal(parsed.length, searchIndex.length);
  assert.ok(parseMs < 1500, `parseo del índice demasiado lento: ${parseMs.toFixed(1)} ms`);
  assert.ok(searchMs < 2000, `41 búsquedas demasiado lentas: ${searchMs.toFixed(1)} ms`);
  const totalBytes = readdirSync(path.join(dataDir, "articles")).reduce(
    (sum, f) => sum + statSync(path.join(dataDir, "articles", f)).size,
    statSync(path.join(dataDir, "search-index.json")).size +
      statSync(path.join(dataDir, "manifest.json")).size +
      statSync(path.join(dataDir, "attribution.json")).size
  );
  assert.ok(totalBytes < 35 * 1024 * 1024, `paquete del diccionario demasiado grande: ${(totalBytes / 1024 / 1024).toFixed(2)} MiB`);
  // Offline: no hay URLs externas en los datos de contenido ni en loaders.
  const loader = read("src/core/dictionary.ts");
  assert.ok(!/https?:\/\//.test(loader), "el cargador no usa APIs externas");
  assert.match(loader, /data\/dictionary-aquifer/);
});
