// Pruebas unitarias y de integración del nuevo buscador bíblico (MCR 3.0).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(key, String(value)); }
  removeItem(key) { this.map.delete(key); }
  clear() { this.map.clear(); }
  key(index) { return [...this.map.keys()][index] ?? null; }
  get length() { return this.map.size; }
}
const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });

const root = process.cwd();
const readText = (rel) => readFileSync(path.join(root, rel), "utf8");
const jsonCache = new Map();
function json(rel) {
  if (!jsonCache.has(rel)) jsonCache.set(rel, JSON.parse(readFileSync(path.join(root, rel), "utf8")));
  return jsonCache.get(rel);
}

const {
  normalizeQuery,
  tokenizeNormalized,
  invPrefix,
  tokenizeWithOffsets,
  findTokenSequence,
} = await import("../src/core/search/text.ts");
const { analyzePhrase, planFragments, STOPWORDS_ES } = await import("../src/core/search/phrase.ts");
const {
  lookupMcrSenses,
  expandRelated,
  expandRelatedFromShards,
} = await import("../src/core/search/mcr.ts");
const { expandBroad, inflectionCandidates, derivationCandidates } = await import("../src/core/search/morphology.ts");
const {
  testamentOfBook,
  booksForTestament,
  chaptersForBook,
  reconcileFilters,
  idMatchesFilters,
} = await import("../src/core/search/filters.ts");
const { executeSearch } = await import("../src/core/search/engine.ts");
const {
  groupResults,
  dedupeResults,
  rankResults,
  highlightVerse,
  compareCanonical,
  escapeHtmlSafe,
} = await import("../src/core/search/results.ts");
const { buildSuggestions, nextSuggestionIndex } = await import("../src/core/search/suggestions.ts");
const { createLexicon } = await import("../src/core/search/lexicon.ts");
const { buildSearchPlan } = await import("../src/core/search/planner.ts");
const {
  DB_VERSION,
  STORE_SEARCH_HISTORY,
} = await import("../src/core/cache/idb.ts");
const {
  normalizeHistoryEntry,
  ensureSearchHistoryLoaded,
  listSearchHistory,
  addSearchHistory,
  deleteSearchHistory,
  clearSearchHistory,
  resetSearchHistoryMemory,
} = await import("../src/core/search/searchHistoryStore.ts");

/* ---------- Utilidades de datos reales ---------- */
const BOOKS = json("public/data/rv1909/spa/index.json");
const MANIFEST = json("public/data/versions/manifest.json");
const VERSIONS = [
  { id: "rv1909", shortName: "RV1909" },
  ...MANIFEST.versions.map((v) => ({ id: v.id, shortName: v.shortName })),
];
const LEXICON = createLexicon(json("public/data/search/lexicon.json"));
const MCR_META = json("public/data/linguistic/mcr-es/meta.json");
const mcrSource = {
  async loadShard(prefix) {
    const file = `public/data/linguistic/mcr-es/shards/${prefix}.json`;
    return existsSync(path.join(root, file)) ? json(file) : null;
  },
};

const repo = {
  async getPostings(versionId, token) {
    const file = `public/data/search/${versionId}/inv/${invPrefix(token)}.json`;
    if (!existsSync(path.join(root, file))) return [];
    return json(file)[token] || [];
  },
  async getVerses(versionId, bookFile) {
    const file = `public/data/search/${versionId}/verses/${bookFile}.json`;
    if (!existsSync(path.join(root, file))) return new Map();
    const rows = json(file);
    return new Map(
      rows.map((r) => [r[0], { id: r[0], ref: r[1], chapter: r[2], number: r[3], text: r[4] }])
    );
  },
};

async function planFor(query, { mode = "exact", phraseMode = null, filters = {}, maxResults } = {}) {
  return buildSearchPlan({
    query,
    mode,
    phraseMode,
    filters: {
      versionIds: ["rv1909"],
      testament: "all",
      bookFile: null,
      chapter: null,
      ...filters,
    },
    books: BOOKS.map((b) => ({ file: b.file, bookName: b.bookName })),
    versions: VERSIONS,
    lexiconData: LEXICON,
    mcrSource,
    maxResults,
  });
}

async function search(query, options) {
  const plan = await planFor(query, options);
  return { plan, response: await executeSearch(plan, repo) };
}

/* ---------- 1. Normalización y resaltado base ---------- */
test("normalización: mayúsculas, tildes, Unicode y espacios", () => {
  assert.equal(normalizeQuery("misericordia"), normalizeQuery("MISERICORDIA"));
  assert.equal(normalizeQuery("corazon"), normalizeQuery("corazón"));
  assert.equal(normalizeQuery("  amor   de Dios  "), "amor de dios");
  assert.equal(normalizeQuery("cafe\u0301"), normalizeQuery("café"));
  assert.deepEqual(tokenizeNormalized(normalizeQuery("  Amor   de DIOS ")), ["amor", "de", "dios"]);
});

/* ---------- 2. Búsqueda textual exacta ---------- */
test("búsqueda exacta: palabra, mayúsculas y tildes equivalen", async () => {
  const a = await search("amor");
  const b = await search("AMOR");
  assert.ok(a.response.results.length > 0, "debe encontrar 'amor' en RV1909");
  assert.equal(a.response.total, b.response.total);
  for (const r of a.response.results) {
    assert.equal(r.matchType, "exact");
    assert.ok(tokenizeNormalized(normalizeQuery(r.text)).includes("amor"));
  }
  const c1 = await search("corazon");
  const c2 = await search("corazón");
  assert.ok(c1.response.total > 0);
  assert.deepEqual(
    c1.response.results.map((r) => r.key).sort(),
    c2.response.results.map((r) => r.key).sort()
  );
});

test("búsqueda exacta: no hay coincidencias parciales incorrectas", async () => {
  const { response } = await search("mar");
  assert.ok(response.total > 0);
  for (const r of response.results) {
    const tokens = tokenizeNormalized(normalizeQuery(r.text));
    assert.ok(tokens.includes("mar"), `'${r.ref}' no contiene el token exacto 'mar'`);
  }
  // 'amar' no se confunde con 'mar'
  const postingsAmar = await repo.getPostings("rv1909", "amar");
  const resultKeys = new Set(response.results.map((r) => r.verse + "-" + r.chapter + "-" + r.bookFile));
  for (const id of postingsAmar.slice(0, 20)) {
    const bf = String(Math.floor(id / 1_000_000)).padStart(2, "0");
    const ch = Math.floor(id / 1000) % 1000;
    const v = id % 1000;
    assert.ok(!resultKeys.has(`${v}-${ch}-${bf}`), "un versículo solo con 'amar' no debe aparecer para 'mar'");
  }
});

/* ---------- 3. Detección de frases: literal y fragmentada ---------- */
test("frases: detección automática, literal y fragmentada", async () => {
  assert.equal(analyzePhrase("amor").isPhrase, false);
  assert.equal(analyzePhrase("amor de Dios").isPhrase, true);
  assert.equal(analyzePhrase("amor de Dios").recommended, "literal");
  assert.equal(analyzePhrase("el amor de Dios hacia nosotros en el mundo").recommended, "fragmented");
  const frag = planFragments(["el", "amor", "de", "dios", "hacia", "nosotros"]);
  assert.ok(frag.fragments.includes("amor") && frag.fragments.includes("dios"));
  assert.ok(!frag.fragments.includes("de") && !frag.fragments.includes("el"));
  assert.ok(STOPWORDS_ES.has("de"));
  assert.ok(frag.minMatches >= 1);

  const literal = await search("reino de Dios", { phraseMode: "literal" });
  assert.ok(literal.response.results.length > 0);
  for (const r of literal.response.results) {
    assert.equal(r.matchType, "literal");
    const tokens = tokenizeNormalized(normalizeQuery(r.text));
    assert.ok(findTokenSequence(tokens, ["reino", "de", "dios"]) >= 0, `${r.ref} debe conservar el orden literal`);
  }

  const fragmented = await search("el amor de Dios hacia nosotros", { phraseMode: "fragmented" });
  assert.ok(fragmented.response.results.length > 0);
  for (const r of fragmented.response.results) {
    const tokens = tokenizeNormalized(normalizeQuery(r.text));
    const hits = ["amor", "dios", "hacia", "nosotros"].filter((t) => tokens.includes(t)).length;
    assert.ok(hits >= fragmented.plan.minMatches);
  }
  // Resultados con frase literal puntúan más alto que fragmentada parcial.
  const litTop = literal.response.results[0];
  const fragTop = fragmented.response.results.find((r) => r.matchType === "fragmented");
  if (fragTop) assert.ok(litTop.score > fragTop.score);
});

/* ---------- 4. MCR 3.0 ---------- */
test("MCR 3.0: metadatos de licencia y procedencia", () => {
  assert.equal(MCR_META.source, "Multilingual Central Repository (MCR) 3.0");
  assert.equal(MCR_META.language, "es");
  assert.equal(MCR_META.license, "CC BY 3.0");
  assert.ok(MCR_META.synsetCount > 30000);
  assert.ok(MCR_META.lemmaCount > 30000);
  assert.ok(MCR_META.attribution.includes("MCR 3.0"));
  assert.match(readText("utils/sources/mcr30/LICENSE"), /Attribution 3\.0 Unported/);
});

test("MCR: recuperación de synsets reales", async () => {
  const senses = await lookupMcrSenses(mcrSource, "amor");
  assert.ok(senses.length >= 3);
  for (const s of senses) {
    assert.match(s.id, /^\d{8}-[asvrn]$/);
    assert.ok(s.terms.includes("amor") || s.terms.some((t) => t === "amor"));
  }
  assert.deepEqual(await lookupMcrSenses(mcrSource, "xzzzqqw"), []);
});

test("MCR: expansión de sinónimos desde el sentido elegido, sin recursión ni duplicados", async () => {
  const exp = await expandRelated(mcrSource, "amar", { corpusFreq: LEXICON.freq });
  const originals = exp.terms.filter((t) => t.kind === "original");
  assert.deepEqual(originals.map((t) => t.token), ["amar"]);
  const syn = exp.terms.filter((t) => t.kind === "synonym");
  assert.ok(syn.length > 0, "amar debe tener sinónimos en MCR");
  const chosen = exp.senses.find((s) => s.used);
  assert.ok(chosen);
  // Todos los sinónimos pertenecen al synset elegido (identidad de sentido).
  const sense = (await lookupMcrSenses(mcrSource, "amar")).find((s) => s.id === chosen.synsetId);
  for (const t of syn) {
    assert.equal(t.synsetId, chosen.synsetId);
    assert.ok(sense.terms.includes(t.token), `${t.token} debe estar en el synset ${chosen.synsetId}`);
  }
  // Sin duplicados.
  const tokens = exp.terms.map((t) => t.token);
  assert.equal(new Set(tokens).size, tokens.length);
  // No expansión recursiva: los términos son solo del synset elegido de 'amar',
  // no sinónimos de segundo nivel (p. ej. sinónimos de 'querer' que no estén en el mismo synset).
  const quererSenses = await lookupMcrSenses(mcrSource, "querer");
  const chosenTerms = new Set(sense.terms);
  for (const qs of quererSenses) {
    if (qs.id === chosen.synsetId) continue;
    for (const term of qs.terms) {
      if (!chosenTerms.has(term) && term !== "querer") {
        assert.ok(!tokens.includes(term), `no debe incluir término de otro synset: ${term}`);
      }
    }
  }
});

test("MCR: palabra con varios sentidos elige uno y lista alternativas; ausencia de entrada", async () => {
  // "fe" tiene varios sentidos; solo se aplica uno (confianza) y el resto se informa.
  const exp = await expandRelated(mcrSource, "fe", { corpusFreq: LEXICON.freq, corpusDisplay: LEXICON.display });
  const senses = await lookupMcrSenses(mcrSource, "fe");
  assert.ok(senses.length > 1);
  const used = exp.senses.filter((s) => s.used);
  assert.equal(used.length, 1, "solo se aplica un sentido por término");
  assert.ok(exp.senses.some((s) => !s.used), "los demás sentidos se listan como alternativas no aplicadas");
  assert.ok(used[0].alternatives.length > 0);
  assert.deepEqual(exp.terms.filter((t) => t.kind === "synonym").map((t) => t.token), ["confianza"]);

  // "corazón" no tiene sentido con sinónimos verificados: no se expande.
  const corazon = await expandRelated(mcrSource, "corazon", { corpusFreq: LEXICON.freq, corpusDisplay: LEXICON.display });
  assert.equal(corazon.terms.filter((t) => t.kind === "synonym").length, 0);
  assert.equal(corazon.senses.filter((s) => s.used).length, 0);

  const unmatched = await expandRelated(mcrSource, "xzzzqqw");
  assert.deepEqual(unmatched.unmatched, ["xzzzqqw"]);
  assert.deepEqual(unmatched.terms, [{ token: "xzzzqqw", kind: "original" }]);

  // Duplicados entre términos originales y sinónimos se eliminan.
  const dup = await expandRelated(mcrSource, ["amar", "amar"]);
  assert.equal(dup.terms.filter((t) => t.token === "amar").length, 1);
});

test("búsqueda relacionada: resultados exactos primero y sinónimos identificados", async () => {
  const { plan, response } = await search("amar", { mode: "related" });
  assert.equal(plan.mode, "related");
  assert.ok(plan.notes.some((n) => n.includes("MCR 3.0")));
  assert.ok(plan.notes.some((n) => n.includes("Sinónimos")) || (plan.changedTerms || []).some((c) => c.kind === "synonym"));
  assert.ok(response.results.length > 0);
  const exact = response.results.filter((r) => r.matchType === "exact");
  const synOnly = response.results.filter((r) => r.matchType === "synonym");
  assert.ok(exact.length > 0);
  if (synOnly.length > 0) {
    assert.ok(Math.min(...exact.map((r) => r.score)) > Math.max(...synOnly.map((r) => r.score)));
    for (const r of synOnly) {
      assert.ok(r.matchedTerms.some((t) => t.kind === "synonym" && t.synsetId));
    }
  }
});

/* ---------- 5. Búsqueda amplia (familias) ---------- */
test("búsqueda amplia: flexión y derivación verificadas de 'amar'", async () => {
  const exp = await expandBroad(["amar"], {
    hasCorpusToken: (t) => !!LEXICON.freq[t],
    hasLemma: async (t) => !!(await mcrSource.loadShard(invPrefix(t)))?.[t],
  });
  const family = exp.variants;
  assert.ok(family.length > 0);
  const tokens = family.map((v) => v.token);
  for (const expected of ["amo", "amas", "amado", "amada", "amando"]) {
    assert.ok(tokens.includes(expected), `falta forma flexionada ${expected}`);
  }
  assert.ok(tokens.includes("amante") || tokens.includes("amor"), "debe incluir derivación verificada");
  const inflection = family.find((v) => v.token === "amado");
  assert.equal(inflection.relation, "inflection");
  const derivation = family.find((v) => v.token === "amante" || v.token === "amor");
  if (derivation) assert.equal(derivation.relation, "derivation");
  assert.ok(derivation?.rule.includes("derivación"));
  // Sin duplicados y sin el original repetido.
  assert.equal(new Set(tokens).size, tokens.length);
  assert.ok(!tokens.includes("amar"));
});

test("búsqueda amplia: falsos positivos por raíces compartidas y términos sin familia", async () => {
  const opts = {
    hasCorpusToken: (t) => !!LEXICON.freq[t],
    hasLemma: async (t) => !!(await mcrSource.loadShard(invPrefix(t)))?.[t],
  };
  // casa no debe generar el masculino 'caso' por invertir la terminación.
  const casa = await expandBroad(["casa"], opts);
  assert.ok(!casa.variants.some((v) => v.token === "caso"));
  assert.ok(casa.variants.every((v) => v.relation === "inflection"));
  // Palabra inventada: sin familia disponible, solo original.
  const none = await expandBroad(["xzzq"], opts);
  assert.equal(none.variants.length, 0);
  assert.deepEqual(none.terms.map((t) => t.token), ["xzzq"]);
  // No se generan derivaciones para no-verbos.
  assert.deepEqual(derivationCandidates("casa"), []);
  // Candidatos flexivos no contienen el propio término.
  assert.ok(inflectionCandidates("amar").every((c) => c.token !== "amar"));
});

test("búsqueda amplia: ejecución en corpus con variantes identificadas", async () => {
  const { plan, response } = await search("amar", { mode: "broad" });
  assert.ok(plan.notes.some((n) => n.includes("Familia léxica")));
  assert.ok(response.results.length > 0);
  const familyOnly = response.results.filter((r) => r.matchType === "family");
  assert.ok(familyOnly.length > 0, "debe haber coincidencias por familia distintas de 'amar'");
  for (const r of familyOnly) {
    assert.ok(r.matchedTerms.some((t) => t.kind === "family" && (t.relation === "inflection" || t.relation === "derivation")));
  }
  const exact = response.results.filter((r) => r.matchType === "exact");
  if (exact.length > 0) {
    assert.ok(Math.min(...exact.map((r) => r.score)) > Math.max(...familyOnly.map((r) => r.score)));
  }
});

/* ---------- 6. Filtros ---------- */
test("filtros: testamento por catálogo canónico, libros y capítulos", () => {
  assert.equal(testamentOfBook("01"), "ot");
  assert.equal(testamentOfBook("39"), "ot");
  assert.equal(testamentOfBook("40"), "nt");
  assert.equal(testamentOfBook("66"), "nt");
  assert.equal(booksForTestament(BOOKS, "ot").length, 39);
  assert.equal(booksForTestament(BOOKS, "nt").length, 27);
  assert.deepEqual(chaptersForBook(BOOKS, "45").slice(0, 3), [1, 2, 3]);
  assert.deepEqual(chaptersForBook(BOOKS, null), []);
  // id canónico BBCCCVVV (libro 45, cap 5, vers 8)
  const id = 45 * 1_000_000 + 5 * 1000 + 8;
  assert.equal(idMatchesFilters(id, { testament: "nt", bookFile: "45", chapter: 5 }), true);
  assert.equal(idMatchesFilters(id, { testament: "ot", bookFile: null, chapter: null }), false);
  assert.equal(idMatchesFilters(id, { testament: "all", bookFile: "45", chapter: 4 }), false);
});

test("filtros: cambio de testamento y de libro reinician filtros inválidos", () => {
  let draft = reconcileFilters(BOOKS, { testament: "all", bookFile: null, chapter: null }, { testament: "nt", bookFile: "45", chapter: 5 });
  assert.deepEqual(draft, { testament: "nt", bookFile: "45", chapter: 5 });
  // Cambiar a AT: el libro de NT deja de ser válido.
  draft = reconcileFilters(BOOKS, draft, { testament: "ot" });
  assert.deepEqual(draft, { testament: "ot", bookFile: null, chapter: null });
  // Génesis solo tiene 50 capítulos; capítulo 51 se reinicia.
  draft = reconcileFilters(BOOKS, { testament: "ot", bookFile: "01", chapter: 50 }, { bookFile: "01" });
  assert.equal(draft.chapter, 50);
  draft = reconcileFilters(BOOKS, draft, { bookFile: "31" }); // Abdías: 1 capítulo
  assert.deepEqual(draft, { testament: "ot", bookFile: "31", chapter: null });
  // Sin libro, el capítulo siempre es null.
  draft = reconcileFilters(BOOKS, { testament: "all", bookFile: null, chapter: 3 }, {});
  assert.equal(draft.chapter, null);
});

test("filtros: combinación versión + testamento + libro + capítulo en la búsqueda", async () => {
  const { plan, response } = await search("gracia", {
    mode: "exact",
    filters: { versionIds: ["rv1909"], testament: "nt", bookFile: "45", chapter: 5 },
  });
  assert.equal(plan.filters.bookFile, "45");
  assert.ok(response.total > 0, "gracia debe aparecer en Romanos 5 RV1909");
  for (const r of response.results) {
    assert.equal(r.versionId, "rv1909");
    assert.equal(r.bookFile, "45");
    assert.equal(r.chapter, 5);
  }
});

test("filtros: 'Todas las versiones' conserva la identidad por versión", async () => {
  const { response } = await search("gracia", {
    filters: { versionIds: VERSIONS.map((v) => v.id) },
    maxResults: 300,
  });
  assert.ok(response.total > 0);
  const versionsSeen = new Set(response.results.map((r) => r.versionId));
  assert.ok(versionsSeen.size >= 2, "debe haber resultados de varias versiones");
  const keys = response.results.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length, "sin duplicados por versión");
  for (const r of response.results) {
    assert.equal(r.key, `${r.versionId}|${r.bookFile}|${r.chapter}|${r.verse}`);
  }
});

/* ---------- 7. Predicciones ---------- */
test("predicciones: prefijos, tildes, historial, MCR y límite", async () => {
  const corpus = json("public/data/search/lexicon.json");
  const shard = json("public/data/linguistic/mcr-es/shards/mi.json");
  const mcrLemmas = Object.keys(shard);
  const sugg = buildSuggestions({
    prefix: "miseri",
    history: [],
    corpus,
    mcrLemmas,
    limit: 8,
  });
  assert.ok(sugg.length > 0 && sugg.length <= 8);
  assert.ok(sugg.every((s) => s.norm.startsWith("miseri")));

  // Tildes: el prefijo sin tilde encuentra términos con tilde y los muestra con ella.
  const accents = buildSuggestions({ prefix: "coraz", history: [], corpus, mcrLemmas: [] });
  assert.ok(accents.some((s) => s.norm === "corazon"));
  const corazon = accents.find((s) => s.norm === "corazon");
  assert.match(corazon.value, /coraz[oó]n/i);

  // Historial primero.
  const withHistory = buildSuggestions({
    prefix: "miseri",
    history: ["misericordia"],
    corpus,
    mcrLemmas: [],
  });
  assert.equal(withHistory[0].source, "history");
  assert.equal(withHistory[0].norm, "misericordia");

  // Términos solo de MCR.
  const mcrOnly = buildSuggestions({ prefix: "miseri", history: [], corpus: [], mcrLemmas });
  assert.ok(mcrOnly.length > 0);
  assert.ok(mcrOnly.every((s) => s.source === "mcr"));

  // Prefijo vacío no sugiere nada.
  assert.deepEqual(buildSuggestions({ prefix: "  ", history: ["amor"], corpus, mcrLemmas: [] }), []);

  // Navegación por teclado (ciclo y sin selección).
  assert.equal(nextSuggestionIndex(-1, 1, 3), 0);
  assert.equal(nextSuggestionIndex(0, 1, 3), 1);
  assert.equal(nextSuggestionIndex(2, 1, 3), 0);
  assert.equal(nextSuggestionIndex(0, -1, 3), 2);
  assert.equal(nextSuggestionIndex(-1, 1, 0), -1);

  // Selección táctil y teclado presentes en la interfaz.
  const feature = readText("src/features/search/index.ts");
  assert.match(feature, /data-suggestion-index/);
  assert.match(feature, /ArrowDown/);
  assert.match(feature, /key === "Enter" && activeSuggestion >= 0/);
  assert.match(feature, /SUGGEST_DEBOUNCE_MS/);
});

/* ---------- 8. Historial ---------- */
test("historial: almacén aditivo search_history en bbs-cache v6", () => {
  assert.equal(DB_VERSION, 6);
  assert.equal(STORE_SEARCH_HISTORY, "search_history");
  const idbSource = readText("src/core/cache/idb.ts");
  assert.match(idbSource, /createObjectStore\(STORE_SEARCH_HISTORY, \{ keyPath: "id" \}\)/);
});

test("historial: guardado, deduplicación, recuperación, borrado y limpieza", async () => {
  storage.clear();
  resetSearchHistoryMemory();
  await ensureSearchHistoryLoaded();
  assert.deepEqual(listSearchHistory(), []);

  const base = {
    query: "amor de Dios",
    mode: "related",
    phraseMode: "literal",
    versionId: "rv1909",
    testament: "nt",
    bookFile: "45",
    chapter: 5,
  };
  const first = await addSearchHistory({ ...base, createdAt: 1000 });
  assert.ok(first);
  const dup = await addSearchHistory({ ...base, query: "  AMOR   de Dios ", createdAt: 2000 });
  assert.equal(listSearchHistory().length, 1, "no duplica la misma búsqueda");
  assert.equal(listSearchHistory()[0].createdAt, 2000);
  assert.equal(dup.id, first.id);

  await addSearchHistory({ ...base, query: "gracia", mode: "exact", phraseMode: null, bookFile: null, chapter: null, createdAt: 3000 });
  await addSearchHistory({ ...base, query: "fe", createdAt: 4000 });
  assert.deepEqual(listSearchHistory().map((e) => e.query), ["fe", "gracia", "amor de Dios"]);

  const target = listSearchHistory().find((e) => e.query === "gracia");
  await deleteSearchHistory(target.id);
  assert.deepEqual(listSearchHistory().map((e) => e.query), ["fe", "amor de Dios"]);

  // Persistencia tras reiniciar la aplicación (respaldo localStorage del almacén).
  resetSearchHistoryMemory();
  await ensureSearchHistoryLoaded();
  assert.deepEqual(listSearchHistory().map((e) => e.query), ["fe", "amor de Dios"]);

  // Restauración de parámetros completos.
  const restored = listSearchHistory().find((e) => e.query === "amor de Dios");
  assert.equal(restored.mode, "related");
  assert.equal(restored.phraseMode, "literal");
  assert.equal(restored.versionId, "rv1909");
  assert.equal(restored.testament, "nt");
  assert.equal(restored.bookFile, "45");
  assert.equal(restored.chapter, 5);
  const draft = reconcileFilters(BOOKS, { testament: "all", bookFile: null, chapter: null }, {
    testament: restored.testament,
    bookFile: restored.bookFile,
    chapter: restored.chapter,
  });
  assert.deepEqual(draft, { testament: "nt", bookFile: "45", chapter: 5 });

  await clearSearchHistory();
  assert.deepEqual(listSearchHistory(), []);
  resetSearchHistoryMemory();
  await ensureSearchHistoryLoaded();
  assert.deepEqual(listSearchHistory(), []);

  // Registros corruptos se ignoran; límite razonable.
  assert.equal(normalizeHistoryEntry({ query: "" }), null);
  assert.equal(normalizeHistoryEntry(null), null);
  for (let i = 0; i < 60; i++) {
    await addSearchHistory({ ...base, query: `consulta ${i}`, createdAt: 10000 + i, mode: "exact", phraseMode: null });
  }
  assert.equal(listSearchHistory().length, 50);
  await clearSearchHistory();
  storage.clear();
});

/* ---------- 9. Resultados: orden, agrupación, duplicados, resaltado ---------- */
test("resultados: agrupación por testamento y libro en orden canónico", () => {
  const mk = (versionId, bookFile, chapter, verse, score = 100, text = "texto") => ({
    key: `${versionId}|${bookFile}|${chapter}|${verse}`,
    versionId,
    versionLabel: versionId.toUpperCase(),
    bookFile,
    bookName: "",
    chapter,
    verse,
    number: verse,
    ref: `${bookFile} ${chapter}:${verse}`,
    text,
    score,
    matchType: "exact",
    matchedTerms: [{ token: "texto", kind: "original" }],
  });
  const list = [
    mk("rv1909", "45", 5, 8),
    mk("rv1909", "01", 2, 24),
    mk("rv1909", "66", 21, 4),
    mk("rv1909", "01", 1, 27),
    mk("rv1909", "19", 23, 1),
    mk("rv1909", "40", 5, 44),
  ];
  const groups = groupResults(list, BOOKS, ["rv1909"]);
  assert.deepEqual(groups.map((g) => g.testament), ["ot", "nt"]);
  assert.equal(groups[0].title, "Antiguo Testamento");
  assert.equal(groups[1].title, "Nuevo Testamento");
  assert.deepEqual(groups[0].books.map((b) => b.bookFile), ["01", "19"]);
  assert.deepEqual(groups[0].books[0].results.map((r) => `${r.chapter}:${r.verse}`), ["1:27", "2:24"]);
  assert.deepEqual(groups[1].books.map((b) => b.bookFile), ["40", "45", "66"]);
  assert.equal(groups[0].books[0].bookName, "Génesis");
  assert.ok(compareCanonical(list[1], list[3]) > 0);
});

test("resultados: eliminación de duplicados y conservación de términos", () => {
  const base = {
    versionId: "rv1909",
    versionLabel: "RV1909",
    bookFile: "45",
    bookName: "Romanos",
    chapter: 5,
    verse: 8,
    number: 8,
    ref: "Romanos 5:8",
    text: "Dios muestra su amor",
    matchType: "synonym",
  };
  const a = { ...base, key: "x", score: 1500, matchedTerms: [{ token: "afecto", kind: "synonym" }] };
  const b = { ...base, key: "y", score: 4000, matchType: "exact", matchedTerms: [{ token: "amor", kind: "original" }] };
  const deduped = dedupeResults([a, b]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].score, 4000);
  assert.equal(deduped[0].matchedTerms.length, 2);
  // Misma referencia en otra versión es otro resultado.
  const otherVersion = { ...b, versionId: "vbl", key: "vbl|45|5|8" };
  assert.equal(dedupeResults([b, otherVersion]).length, 2);
  assert.ok(rankResults([a, b])[0].score >= rankResults([a, b])[1].score);
});

test("resultados: resaltado correcto, seguro y sin coincidencias parciales", () => {
  const text = "El amor de Dios y <script>alert(1)</script> amar sin miedo";
  const { html, spans } = highlightVerse(text, [
    { token: "amor", kind: "original" },
    { token: "afecto", kind: "synonym" },
    { token: "amar", kind: "family" },
  ]);
  assert.equal(spans.length, 2);
  assert.equal(spans[0].text, "amor");
  assert.equal(spans[0].kind, "original");
  assert.equal(spans[1].text, "amar");
  assert.equal(spans[1].kind, "family");
  assert.ok(html.includes('search-hl-original'));
  assert.ok(html.includes('search-hl-family'));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  // 'mar' no resalta dentro de 'amar'.
  const partial = highlightVerse("amar mar", [{ token: "mar", kind: "original" }]);
  assert.equal(partial.spans.length, 1);
  assert.equal(partial.spans[0].text, "mar");
  // Frase literal: un solo resaltado continuo.
  const phrase = highlightVerse("porque de tal manera amó Dios al mundo", [{ token: "de", kind: "original" }, { token: "tal", kind: "original" }, { token: "manera", kind: "original" }, { token: "amo", kind: "original" }], ["de", "tal", "manera", "amo"]);
  assert.equal(phrase.spans.length, 1);
  assert.equal(phrase.spans[0].text, "de tal manera amó");
  assert.equal(escapeHtmlSafe('<a href="x">&</a>'), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
});

test("navegación al lector: acción existente con versión del resultado", () => {
  const reading = readText("src/features/reading/index.ts");
  const feature = readText("src/features/search/index.ts");
  assert.match(reading, /registerAction\(\s*"reading:openVersion"/);
  assert.match(reading, /navigateToVerse\(file, chapter, target\)/);
  assert.match(feature, /hasAction\("reading:openVersion"\)/);
  assert.match(feature, /runAction\("reading:openVersion", file, chapterNum, targetVerse, versionId\)/);
});

test("interfaz: controles y estados requeridos presentes", () => {
  const feature = readText("src/features/search/index.ts");
  for (const needle of [
    "search-filter-version",
    "search-filter-testament",
    "search-filter-book",
    "search-filter-chapter",
    "search-phrase-mode",
    "search-history-list",
    "search-history-clear",
    "search-suggestions",
    "search-clear-btn",
    "search-result",
    "search-more",
    "Antiguo Testamento",
    "Nuevo Testamento",
    "Todas las versiones",
    "console.error(",
  ]) {
    assert.ok(feature.includes(needle), `falta ${needle} en la interfaz`);
  }
  const css = readText("src/features/search/styles.css");
  assert.match(css, /search-hl-original/);
  assert.match(css, /search-hl-synonym/);
  assert.match(css, /search-hl-family/);
  assert.match(css, /min-height: 44px/);
});

test("rendimiento básico: búsqueda exacta y relacionada en milisegundos razonables", async () => {
  const t0 = performance.now();
  const exact = await search("amor");
  const t1 = performance.now();
  const related = await search("amor", { mode: "related" });
  const t2 = performance.now();
  assert.ok(exact.response.total > 0);
  assert.ok(related.response.total >= exact.response.total);
  // Margen amplio para CI/hardware modesto; se registra para el informe.
  assert.ok(t1 - t0 < 5000, `búsqueda exacta demasiado lenta: ${(t1 - t0).toFixed(1)} ms`);
  assert.ok(t2 - t1 < 5000, `búsqueda relacionada demasiado lenta: ${(t2 - t1).toFixed(1)} ms`);
});
