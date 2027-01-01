// Pruebas de calidad lingüística y regresión del buscador:
// selección conservadora de sentidos MCR 3.0, separación flexión/derivación,
// diagnóstico fiel y casos positivos/negativos de relevancia.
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
const jsonCache = new Map();
function json(rel) {
  if (!jsonCache.has(rel)) jsonCache.set(rel, JSON.parse(readFileSync(path.join(root, rel), "utf8")));
  return jsonCache.get(rel);
}

const { invPrefix } = await import("../src/core/search/text.ts");
const { createLexicon } = await import("../src/core/search/lexicon.ts");
const { buildSearchPlan } = await import("../src/core/search/planner.ts");
const { expandRelated } = await import("../src/core/search/mcr.ts");
const { expandBroad } = await import("../src/core/search/morphology.ts");
const { executeSearch } = await import("../src/core/search/engine.ts");
const { tokenizeNormalized, normalizeQuery } = await import("../src/core/search/text.ts");

const BOOKS = json("public/data/rv1909/spa/index.json");
const MANIFEST = json("public/data/versions/manifest.json");
const VERSIONS = [
  { id: "rv1909", shortName: "RV1909" },
  ...MANIFEST.versions.map((v) => ({ id: v.id, shortName: v.shortName })),
];
const LEXICON = createLexicon(json("public/data/search/lexicon.json"));
const MCR_META = json("public/data/linguistic/mcr-es/meta.json");
const QUALITY_RAW = json("public/data/linguistic/mcr-es/quality.json");
const QUALITY = {
  homographRisks: QUALITY_RAW.homographRisks,
  lemmas: Object.fromEntries(
    Object.entries(QUALITY_RAW.lemmas).map(([lemma, row]) => [
      lemma,
      { poly: row[0], pos: row[1], display: row[2] },
    ])
  ),
};
const mcrSource = {
  async loadShard(prefix) {
    const file = `public/data/linguistic/mcr-es/shards/${prefix}.json`;
    return existsSync(path.join(root, file)) ? json(file) : null;
  },
};

async function planFor(query, mode) {
  return buildSearchPlan({
    query,
    mode,
    filters: { versionIds: ["rv1909"], testament: "all", bookFile: null, chapter: null },
    books: BOOKS.map((b) => ({ file: b.file, bookName: b.bookName })),
    versions: VERSIONS,
    lexiconData: LEXICON,
    mcrSource,
    qualityData: QUALITY,
  });
}

const repo = {
  async getPostings(versionId, token) {
    const file = `public/data/search/${versionId}/inv/${invPrefix(token)}.json`;
    if (!existsSync(path.join(root, file))) return [];
    return json(file)[token] || [];
  },
  async getVerses(versionId, bookFile) {
    const file = `public/data/search/${versionId}/verses/${bookFile}.json`;
    if (!existsSync(path.join(root, file))) return new Map();
    return new Map(
      json(file).map((r) => [r[0], { id: r[0], ref: r[1], chapter: r[2], number: r[3], text: r[4] }])
    );
  },
};

const CORPUS = [
  "amor", "misericordia", "gracia", "justicia", "fe", "esperanza", "salvación", "pecado",
  "arrepentimiento", "santidad", "sabiduría", "conocimiento", "perdón", "ira", "paz", "gloria",
  "espíritu", "carne", "vida", "muerte", "luz", "tinieblas", "reino", "verdad", "alianza",
  "adoración", "corazón", "cielo", "sol", "amar", "venia", "amo", "temor", "mundo",
];

/* ---------- 1. Regresión obligatoria: «amor» ---------- */
test("regresión «amor»: sinónimos verificados y sin asociaciones temáticas", async () => {
  const plan = await planFor("amor", "related");
  const synonyms = plan.terms.filter((t) => t.kind === "synonym").map((t) => t.token);
  assert.deepEqual(synonyms.slice().sort(), ["afecto", "carino"]);

  // El synset de tratamiento cariñoso no se usa como sinónimo.
  for (const forbidden of ["cielo", "sol", "corazon", "amado", "amor"]) {
    assert.ok(!synonyms.includes(forbidden), `«${forbidden}» no debe usarse como sinónimo de amor`);
    assert.ok(!plan.changedTerms?.some((c) => c.kind === "synonym" && c.token === forbidden));
  }

  const mcr = plan.diagnostics.mcr;
  assert.ok(mcr);
  const used = mcr.senses.filter((s) => s.used);
  assert.equal(used.length, 1);
  assert.equal(used[0].synsetId, "04627241-n");
  assert.deepEqual(used[0].synonyms.map((s) => s.token).sort(), ["afecto", "carino"]);
  assert.ok(used[0].synonyms.every((s) => s.support >= 0.26));

  // El sentido 09849598-n (amado, cariño, cielo, corazón, sol) se descarta por heterogéneo.
  const discarded = mcr.senses.filter((s) => !s.used);
  const endearment = discarded.find((s) => s.synsetId === "09849598-n");
  assert.ok(endearment, "debe informarse el sentido 09849598-n como descartado");
  assert.match(endearment.reason, /demasiado grande|heterogéneo/);
  assert.ok(endearment.terms.includes("cielo") && endearment.terms.includes("sol"));
  assert.ok(mcr.senses.every((s) => s.used || s.synsetId !== "13931889-n" || "presente"));

  // Diagnóstico fiel: solo los sinónimos usados aparecen como tales.
  assert.deepEqual(mcr.synonyms.map((s) => s.token).sort(), ["afecto", "carino"]);
  assert.equal(mcr.synonyms.length, synonyms.length);
  assert.deepEqual(
    mcr.excluded.filter((e) => e.synsetId === "09849598-n").map((e) => e.term).sort(),
    ["amado", "cielo", "corazon", "sol"]
  );
  // El sentido descartado conserva todos sus términos para transparencia.
  assert.deepEqual(endearment.terms.slice().sort(), ["amado", "amor", "carino", "cielo", "corazon", "sol"]);
  assert.ok(!plan.notes.some((n) => /sentido usado.*cielo/.test(n)));
  // «amores» no es un sinónimo semántico: es flexión y solo aparece en búsqueda amplia.
  assert.ok(!synonyms.includes("amores"));
  const broad = await planFor("amor", "broad");
  const amores = broad.terms.find((t) => t.token === "amores");
  assert.equal(amores?.relation, "inflection");
});

test("regresión «amor»: «amado» es relación morfológica, no sinónimo automático", async () => {
  // Con el límite de synset desactivado se evalúa 09849598-n término a término.
  const exp = await expandRelated(mcrSource, "amor", {
    corpusFreq: LEXICON.freq,
    corpusDisplay: LEXICON.display,
    homographRisks: QUALITY.homographRisks,
    maxSynsetTerms: 99,
  });
  const amado = exp.excluded.find((e) => e.term === "amado" && e.synsetId === "09849598-n");
  assert.ok(amado, "amado debe quedar registrado como excluido");
  assert.match(amado.reason, /relación morfológica \(derivation\)|relación morfológica \(inflection\)/);
  assert.match(amado.detail, /amar/);
  assert.ok(!exp.terms.some((t) => t.kind === "synonym" && t.token === "amado"));
  for (const term of ["cielo", "sol", "corazon"]) {
    const ex = exp.excluded.find((e) => e.term === term && e.synsetId === "09849598-n");
    assert.ok(ex, `${term} debe quedar excluido y documentado`);
    assert.ok(!exp.terms.some((t) => t.kind === "synonym" && t.token === term));
  }
});

/* ---------- 2. Selección conservadora de sentidos ---------- */
test("selección de sentidos: expansiones verificadas y límites conservadores", async () => {
  const fe = await planFor("fe", "related");
  assert.deepEqual(fe.terms.filter((t) => t.kind === "synonym").map((t) => t.token), ["confianza"]);
  assert.equal(fe.diagnostics.mcr.senses.filter((s) => s.used).length, 1);

  const amar = await planFor("amar", "related");
  assert.deepEqual(amar.terms.filter((t) => t.kind === "synonym").map((t) => t.token), ["querer"]);

  const salvacion = await planFor("salvación", "related");
  assert.deepEqual(salvacion.terms.filter((t) => t.kind === "synonym").map((t) => t.token), ["redencion"]);

  // Sin sinónimos claros no se expande.
  for (const q of ["gracia", "corazón", "justicia", "misericordia", "muerte", "paz", "cielo", "sabiduría"]) {
    const plan = await planFor(q, "related");
    assert.equal(plan.terms.filter((t) => t.kind === "synonym").length, 0, `«${q}» no debe expandir`);
    assert.equal(plan.diagnostics.mcr.limited, true);
    assert.equal(plan.diagnostics.mcr.senses.filter((s) => s.used).length, 0);
    assert.ok(plan.diagnostics.mcr.senses.length > 0, `«${q}» debe informar sentidos evaluados`);
  }
  // Gracia no debe producir aire/garbo/broma/chiste por asociación.
  const gracia = await planFor("gracia", "related");
  for (const bad of ["aire", "garbo", "broma", "chiste"]) {
    assert.ok(!gracia.terms.some((t) => t.token === bad));
  }
  assert.ok(gracia.diagnostics.mcr.excluded.some((e) => e.term === "aire"));
});

test("homónimos y ambigüedad: perdón/venia, amo, vino no se expanden", async () => {
  assert.ok(QUALITY.homographRisks.venia);
  assert.equal(QUALITY.homographRisks.venia.corpus, "venía");

  const perdon = await planFor("perdón", "related");
  assert.equal(perdon.terms.filter((t) => t.kind === "synonym").length, 0);
  const veniaEx = perdon.diagnostics.mcr.excluded.find((e) => e.term === "venia");
  assert.ok(veniaEx);
  assert.match(veniaEx.reason, /homógrafo/);

  for (const q of ["amo", "venia", "vino"]) {
    const plan = await planFor(q, "related");
    assert.equal(plan.terms.filter((t) => t.kind === "synonym").length, 0, `«${q}» no debe expandir`);
    assert.equal(plan.diagnostics.mcr.limited, true);
    assert.ok(
      plan.diagnostics.mcr.senses.some((s) => /ambiguo|sinónimos/.test(s.reason || "")),
      "debe explicar el motivo"
    );
  }
});

/* ---------- 3. Familias léxicas: flexión vs derivación ---------- */
test("búsqueda amplia: separación entre flexión y derivación con procedencia y confianza", async () => {
  const amar = await planFor("amar", "broad");
  const famAmar = amar.diagnostics.family;
  const inflAmar = famAmar.inflections.map((v) => v.token);
  const derAmar = famAmar.derivations.map((v) => v.token);
  for (const form of ["amo", "amas", "amamos", "amado", "amando"]) assert.ok(inflAmar.includes(form), `falta flexión ${form}`);
  assert.ok(derAmar.includes("amante") && derAmar.includes("amable") && derAmar.includes("amor"));
  assert.ok(!derAmar.includes("amado"), "amado es flexión, no derivación");
  assert.equal(new Set([...inflAmar, ...derAmar]).size, inflAmar.length + derAmar.length);
  const variants = [...famAmar.inflections, ...famAmar.derivations];
  for (const v of variants) {
    assert.equal(v.sourceToken, "amar");
    assert.ok(v.provenance && v.provenance.length > 0);
    assert.ok(v.confidence === "alta" || v.confidence === "media");
    assert.ok(v.rule);
  }

  const amor = await planFor("amor", "broad");
  const famAmor = amor.diagnostics.family;
  assert.deepEqual(famAmor.inflections.map((v) => v.token), ["amores"]);
  const derAmor = famAmor.derivations.map((v) => v.token);
  assert.ok(derAmor.includes("amoroso"));
  assert.ok(derAmor.includes("amorosa"));
  assert.ok(derAmor.includes("amorosamente"));
  assert.ok(derAmor.includes("enamorado"));
  assert.ok(!famAmor.inflections.some((v) => v.token === "amoroso"));
  assert.ok(famAmor.derivations.every((v) => v.sourceToken === "amor" && v.provenance && v.confidence));
  // El original no se repite como variante.
  assert.ok(!amor.terms.some((t) => t.kind === "family" && t.token === "amor"));
});

test("búsqueda amplia: no conjuga sustantivos y bloquea falsos positivos auditados", async () => {
  const lugar = await planFor("lugar", "broad");
  assert.ok(lugar.diagnostics.family.inflections.some((v) => v.token === "lugares"));
  assert.ok(!lugar.terms.some((t) => t.token === "lugo" || t.token === "lugas"));
  assert.ok(lugar.diagnostics.family.derivations.length === 0);

  const opts = {
    hasCorpusToken: (t) => !!LEXICON.freq[t],
    hasLemma: async (t) => !!QUALITY.lemmas[t],
    getLemmaPos: (t) => QUALITY.lemmas[t]?.pos,
    isHomographRisk: (t) => !!QUALITY.homographRisks[t],
  };
  const saber = await expandBroad(["saber"], opts);
  assert.ok(!saber.variants.some((v) => v.token === "sabor" && v.relation === "derivation"));
  assert.ok(saber.discarded.some((d) => d.token === "sabor" && d.reason === "exclusión léxica auditada"));

  const estar = await expandBroad(["estar"], opts);
  for (const bad of ["estante", "estantes", "estable", "estables", "estacion", "estaciones"]) {
    assert.ok(!estar.variants.some((v) => v.token === bad), `estar no debe derivar ${bad}`);
  }
  const elegir = await expandBroad(["elegir"], opts);
  assert.ok(!elegir.variants.some((v) => v.token.startsWith("elegante")));

  const orar = await expandBroad(["orar"], opts);
  assert.ok(!orar.variants.some((v) => v.token === "oro"), "orar no debe incluir oro (ni flexión ni derivación)");
  assert.ok(orar.variants.some((v) => v.token === "oracion" && v.relation === "derivation"));
});

/* ---------- 4. Diagnóstico fiel y corpus completo ---------- */
test("diagnóstico: refleja exactamente la expansión ejecutada en todo el corpus", async () => {
  for (const q of CORPUS) {
    for (const mode of ["related", "broad"]) {
      const plan = await planFor(q, mode);
      const tokens = plan.terms.map((t) => t.token);
      assert.equal(new Set(tokens).size, tokens.length, `${q}/${mode}: términos duplicados`);
      const applied = plan.terms.filter((t) => t.kind !== "original");
      if (mode === "related") {
        const mcr = plan.diagnostics.mcr;
        assert.ok(mcr, `${q}: falta diagnóstico MCR`);
        assert.deepEqual(
          mcr.synonyms.map((s) => s.token).sort(),
          applied.filter((t) => t.kind === "synonym").map((t) => t.token).sort()
        );
        for (const s of mcr.synonyms) {
          const term = plan.terms.find((t) => t.token === s.token && t.kind === "synonym");
          assert.ok(term && term.synsetId === s.synsetId, `${q}: diagnóstico no coincide con el término aplicado`);
        }
        // Todo sinónimo aplicado pertenece al synset usado y ningún descartado participa.
        // Las formas puente de familia (p. ej. tinieblas → tiniebla) no tienen synset.
        const usedIds = new Set(mcr.senses.filter((s) => s.used).map((s) => s.synsetId));
        for (const t of applied.filter((t) => t.kind === "synonym")) {
          assert.ok(usedIds.has(t.synsetId), `${q}: sinónimo sin synset usado`);
        }
        for (const t of applied.filter((t) => t.kind === "family")) {
          assert.ok(t.relation === "inflection" || t.relation === "derivation", `${q}: familia sin relación`);
        }
        const appliedTokens = new Set(applied.map((t) => t.token));
        for (const ex of mcr.excluded) {
          assert.ok(!appliedTokens.has(ex.term), `${q}: «${ex.term}» está excluido pero se aplicó`);
        }
        for (const t of applied) {
          assert.notEqual(t.token, plan.tokens[0], "autociclo de expansión");
          assert.ok(!["cielo", "sol", "corazon", "amado"].includes(t.token) || q !== "amor");
        }
      } else {
        const fam = plan.diagnostics.family;
        assert.ok(fam, `${q}: falta diagnóstico de familia`);
        const diagTokens = [...fam.inflections, ...fam.derivations].map((v) => v.token).sort();
        assert.deepEqual(diagTokens, applied.filter((t) => t.kind === "family").map((t) => t.token).sort());
        for (const v of [...fam.inflections, ...fam.derivations]) {
          assert.ok(v.provenance && v.confidence && v.relation);
          assert.ok(v.token !== q, "la variante no puede ser el original");
        }
        const appliedTokens = new Set(applied.map((t) => t.token));
        for (const d of fam.discarded) {
          assert.ok(!appliedTokens.has(d.token), `${q}: variante descartada aplicada: ${d.token}`);
        }
        // Lo usado en notas no puede incluir descartados.
        const notes = plan.notes.join(" ");
        if (notes.includes("Familia léxica:")) {
          const line = plan.notes.find((n) => n.startsWith("Familia léxica:")) || "";
          for (const d of fam.discarded.slice(0, 200)) {
            assert.ok(!line.includes(`${d.token} (`), `${q}: nota incluye variante descartada ${d.token}`);
          }
        }
      }
    }
  }
});

test("relevancia: la expansión recupera sinónimos reales y no cuela asociaciones", async () => {
  const amarPlan = await planFor("amar", "related");
  const amarRes = await executeSearch(amarPlan, repo);
  const quererOnly = amarRes.results.filter(
    (r) =>
      r.matchType === "synonym" &&
      r.matchedTerms.some((t) => t.kind === "synonym" && t.token === "querer") &&
      !tokenizeNormalized(normalizeQuery(r.text)).includes("amar")
  );
  assert.ok(quererOnly.length >= 1, "amar debe recuperar pasajes con «querer» sin «amar»");

  const amorPlan = await planFor("amor", "related");
  const amorRes = await executeSearch(amorPlan, repo);
  const allowed = new Set(["afecto", "carino"]);
  for (const r of amorRes.results) {
    for (const t of r.matchedTerms) {
      if (t.kind === "synonym") {
        assert.ok(allowed.has(t.token), `sinónimo no verificado en resultado: ${t.token}`);
        assert.ok(!["cielo", "sol", "corazon", "amado"].includes(t.token));
      }
    }
  }
  const added = amorRes.results.filter((r) => r.matchType === "synonym");
  assert.ok(added.length > 0, "amor debe añadir resultados por afecto/cariño");
});

/* ---------- 5. Datos y auditoría ---------- */
test("datos compactados: metadatos corregidos, quality.json y auditoría reproducible", () => {
  assert.equal(MCR_META.schemaVersion, 2);
  assert.equal(MCR_META.pairCount, 57221);
  assert.equal(MCR_META.derivationalRelations, 0);
  assert.equal(MCR_META.synsetCount, 38340);
  assert.equal(MCR_META.lemmaCount, 35919);
  assert.ok(MCR_META.attribution.includes("MCR 3.0"));
  assert.equal(MCR_META.license, "CC BY 3.0");
  assert.ok(QUALITY_RAW.lemmas.amor[0] === 8 && QUALITY_RAW.lemmas.amor[1] === "n");
  assert.ok(Object.keys(QUALITY_RAW.homographRisks).length >= 100);
  assert.ok(existsSync(path.join(root, "utils/audit-linguistic.mjs")));
  assert.ok(existsSync(path.join(root, "utils/evaluate-linguistic-corpus.mjs")));
  const audit = json("docs/linguistic-audit.json");
  assert.ok(audit.totals.lemmasExamined >= 35919);
  assert.ok(audit.totals.synsetsExamined >= 38340);
  assert.ok(audit.issueCategories.some((c) => c.id === "synsets-heterogeneos" && c.detected > 0));
  const corpus = json("docs/linguistic-corpus.json");
  assert.equal(corpus.summary.positivesPassed, corpus.summary.positivesTotal);
  assert.equal(corpus.summary.negativesPassed, corpus.summary.negativesTotal);
});
