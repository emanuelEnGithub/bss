/**
 * Evaluación reproducible de relevancia sobre un corpus lingüístico de 30
 * consultas bíblicas (conceptos, polisémicos y homónimos).
 *
 * Para cada consulta compara búsqueda exacta, relacionada y amplia, muestra
 * qué variantes/sentidos se usan y descartan, y comprueba casos positivos
 * (sinónimos que recuperan pasajes sin la palabra original) y negativos
 * (asociaciones que no deben expandirse).
 *
 * Uso: npm run evaluate:linguistic
 * Salida: docs/linguistic-corpus.json y docs/linguistic-corpus.md
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { invPrefix } from "../src/core/search/text.ts";
import { buildSearchPlan } from "../src/core/search/planner.ts";
import { executeSearch } from "../src/core/search/engine.ts";
import { createLexicon } from "../src/core/search/lexicon.ts";

const ROOT = process.cwd();
const jsonCache = new Map();
function json(rel) {
  if (!jsonCache.has(rel)) jsonCache.set(rel, JSON.parse(readFileSync(path.join(ROOT, rel), "utf8")));
  return jsonCache.get(rel);
}

const BOOKS = json("public/data/rv1909/spa/index.json");
const MANIFEST = json("public/data/versions/manifest.json");
const VERSIONS = [
  { id: "rv1909", shortName: "RV1909" },
  ...MANIFEST.versions.map((v) => ({ id: v.id, shortName: v.shortName })),
];
const LEXICON = createLexicon(json("public/data/search/lexicon.json"));
const qualityRaw = json("public/data/linguistic/mcr-es/quality.json");
const qualityData = {
  homographRisks: qualityRaw.homographRisks,
  lemmas: Object.fromEntries(
    Object.entries(qualityRaw.lemmas).map(([lemma, row]) => [
      lemma,
      { poly: row[0], pos: row[1], display: row[2] },
    ])
  ),
};
const shardCache = new Map();
const mcrSource = {
  async loadShard(prefix) {
    if (shardCache.has(prefix)) return shardCache.get(prefix);
    const file = `public/data/linguistic/mcr-es/shards/${prefix}.json`;
    const data = existsSync(path.join(ROOT, file)) ? json(file) : null;
    shardCache.set(prefix, data);
    return data;
  },
};
const repo = {
  async getPostings(versionId, token) {
    const file = `public/data/search/${versionId}/inv/${invPrefix(token)}.json`;
    if (!existsSync(path.join(ROOT, file))) return [];
    return json(file)[token] || [];
  },
  async getVerses(versionId, bookFile) {
    const file = `public/data/search/${versionId}/verses/${bookFile}.json`;
    if (!existsSync(path.join(ROOT, file))) return new Map();
    return new Map(
      json(file).map((r) => [r[0], { id: r[0], ref: r[1], chapter: r[2], number: r[3], text: r[4] }])
    );
  },
};

/** Corpus de conceptos bíblicos, polisémicos y homónimos. */
const QUERIES = [
  { query: "amor", group: "concepto" },
  { query: "misericordia", group: "concepto" },
  { query: "gracia", group: "concepto" },
  { query: "justicia", group: "concepto" },
  { query: "fe", group: "concepto" },
  { query: "esperanza", group: "concepto" },
  { query: "salvación", group: "concepto" },
  { query: "pecado", group: "concepto" },
  { query: "arrepentimiento", group: "concepto" },
  { query: "santidad", group: "concepto" },
  { query: "sabiduría", group: "concepto" },
  { query: "conocimiento", group: "concepto" },
  { query: "perdón", group: "concepto" },
  { query: "ira", group: "concepto" },
  { query: "paz", group: "concepto" },
  { query: "gloria", group: "concepto" },
  { query: "espíritu", group: "concepto" },
  { query: "carne", group: "concepto" },
  { query: "vida", group: "concepto" },
  { query: "muerte", group: "concepto" },
  { query: "luz", group: "concepto" },
  { query: "tinieblas", group: "concepto" },
  { query: "reino", group: "concepto" },
  { query: "verdad", group: "concepto" },
  { query: "alianza", group: "concepto" },
  { query: "adoración", group: "concepto" },
  { query: "corazón", group: "polisémico" },
  { query: "cielo", group: "polisémico" },
  { query: "sol", group: "polisémico" },
  { query: "amar", group: "polisémico" },
  { query: "venia", group: "homónimo" },
  { query: "amo", group: "homónimo" },
  { query: "temor", group: "polisémico" },
  { query: "mundo", group: "polisémico" },
];

async function planFor(query, mode) {
  return buildSearchPlan({
    query,
    mode,
    filters: { versionIds: ["rv1909"], testament: "all", bookFile: null, chapter: null },
    books: BOOKS.map((b) => ({ file: b.file, bookName: b.bookName })),
    versions: VERSIONS,
    lexiconData: LEXICON,
    mcrSource,
    qualityData,
    maxResults: 600,
  });
}

function summarizeTerms(plan) {
  return {
    applied: plan.terms.map((t) => ({
      token: t.token,
      kind: t.kind,
      relation: t.relation,
      rule: t.rule,
      synsetId: t.synsetId,
      support: t.support,
      confidence: t.confidence,
      provenance: t.provenance,
    })),
    notes: plan.notes,
    diagnostics: plan.diagnostics,
  };
}

function countMatchTypes(response) {
  const counts = {};
  for (const r of response.results) counts[r.matchType] = (counts[r.matchType] || 0) + 1;
  return counts;
}

const NEGATIVE_RULES = [
  { query: "amor", mode: "related", forbiddenSynonyms: ["cielo", "sol", "corazon", "corazón", "amado", "amor"], reason: "asociación temática/trato cariñoso o forma morfológica, no sinónimo" },
  { query: "gracia", mode: "related", forbiddenSynonyms: ["aire", "garbo", "broma", "chiste"], reason: "sentidos de elegancia/broma sin apoyo suficiente" },
  { query: "perdón", mode: "related", forbiddenSynonyms: ["venia"], reason: "homógrafo venia/venía" },
  { query: "corazón", mode: "related", forbiddenSynonyms: ["alma", "centro", "medio", "ojo", "cielo", "amor"], reason: "synsets grandes o de apoyo débil" },
  { query: "saber", mode: "broad", forbiddenDerivations: ["sabor"], reason: "falso positivo léxico" },
  { query: "estar", mode: "broad", forbiddenDerivations: ["estante", "estantes", "estable", "estables", "estacion", "estación", "estaciones"], reason: "falso positivo léxico" },
  { query: "elegir", mode: "broad", forbiddenDerivations: ["elegante", "elegantes"], reason: "falso positivo léxico" },
  { query: "orar", mode: "broad", forbiddenDerivations: ["oro"], reason: "falso positivo léxico y homógrafo" },
  { query: "venia", mode: "related", forbiddenSynonyms: ["perdon", "perdón"], reason: "consulta ambigua venia/venía: no debe expandirse como perdón" },
  { query: "amo", mode: "related", forbiddenSynonyms: ["dueno", "dueño", "propietario"], reason: "consulta ambigua amo/amó/yo amo: no debe expandirse como dueño" },
];

const POSITIVE_RULES = [
  { query: "amar", mode: "related", expectSynonym: "querer", minResultsWithoutOriginal: 1 },
  { query: "fe", mode: "related", expectSynonym: "confianza", minResultsWithoutOriginal: 1 },
  { query: "salvación", mode: "related", expectSynonym: "redencion", minResultsWithoutOriginal: 1 },
  { query: "amor", mode: "related", expectSynonym: "afecto", minResultsWithoutOriginal: 1 },
  { query: "amar", mode: "broad", expectRelation: "inflection", minResultsWithoutOriginal: 1 },
  { query: "amar", mode: "broad", expectRelation: "derivation", minResultsWithoutOriginal: 1 },
];

const results = [];
for (const item of QUERIES) {
  const entry = { query: item.query, group: item.group, modes: {} };
  for (const mode of ["exact", "related", "broad"]) {
    const plan = await planFor(item.query, mode);
    const response = await executeSearch(plan, repo);
    entry.modes[mode] = {
      appliedTerms: summarizeTerms(plan).applied.filter((t) => t.kind !== "original"),
      diagnosis: summarizeTerms(plan).diagnostics,
      notes: plan.notes,
      total: response.total,
      returned: response.results.length,
      matchTypes: countMatchTypes(response),
    };
  }
  results.push(entry);
}

/* ---------- Casos positivos y negativos ---------- */
const positives = [];
for (const rule of POSITIVE_RULES) {
  const plan = await planFor(rule.query, rule.mode);
  const response = await executeSearch(plan, repo);
  const applied = plan.terms.filter((t) => t.kind !== "original");
  let matched = [];
  if (rule.expectSynonym) {
    matched = applied.filter((t) => t.kind === "synonym" && t.token === rule.expectSynonym);
  } else if (rule.expectRelation) {
    matched = applied.filter((t) => t.kind === "family" && t.relation === rule.expectRelation);
  }
  const withoutOriginal = response.results.filter((r) => {
    if (r.matchType !== "synonym" && r.matchType !== "family") return false;
    const tokens = r.matchedTerms.filter((t) => t.kind !== "original").map((t) => t.token);
    return !tokens.includes(plan.tokens[0]);
  });
  const ok = matched.length > 0 && withoutOriginal.length >= rule.minResultsWithoutOriginal;
  positives.push({
    ...rule,
    passed: ok,
    applied: matched.map((t) => t.token),
    addedResults: response.total,
    resultsWithoutOriginal: withoutOriginal.length,
    sampleRefs: withoutOriginal.slice(0, 5).map((r) => `${r.ref} [${r.matchedTerms.filter((t) => t.kind !== "original").map((t) => t.token).join(",")}]`),
  });
}

const negatives = [];
for (const rule of NEGATIVE_RULES) {
  const plan = await planFor(rule.query, rule.mode);
  const response = await executeSearch(plan, repo);
  const applied = plan.terms.filter((t) => t.kind !== "original");
  const forbidden = new Set(rule.forbiddenSynonyms || rule.forbiddenDerivations || []);
  const usedForbidden = applied.filter((t) => forbidden.has(t.token)).map((t) => t.token);
  const resultForbidden = [];
  for (const r of response.results) {
    for (const t of r.matchedTerms) {
      if (t.kind !== "original" && forbidden.has(t.token)) resultForbidden.push(`${r.ref}:${t.token}`);
    }
  }
  negatives.push({
    ...rule,
    passed: usedForbidden.length === 0 && resultForbidden.length === 0,
    usedForbidden,
    resultForbidden: resultForbidden.slice(0, 5),
    appliedRelated: applied.filter((t) => t.kind === "synonym").map((t) => t.token),
    appliedFamily: applied.filter((t) => t.kind === "family").map((t) => `${t.token}(${t.relation})`),
  });
}

/* ---------- Evaluación de utilidad (exacta vs relacionada/amplia) ---------- */
const usefulness = results.map((r) => {
  const exact = r.modes.exact.total;
  const related = r.modes.related;
  const broad = r.modes.broad;
  const synonymOnly = related.matchTypes.synonym || 0;
  const familyOnly = broad.matchTypes.family || 0;
  return {
    query: r.query,
    exact,
    related: related.total,
    broad: broad.total,
    relatedAdded: related.total - exact,
    relatedSynonymOnly: synonymOnly,
    broadAdded: broad.total - exact,
    broadFamilyOnly: familyOnly,
    relatedExpansion: related.appliedTerms.filter((t) => t.kind === "synonym").map((t) => t.token),
    broadExpansion: broad.appliedTerms.filter((t) => t.kind === "family").map((t) => `${t.token}(${t.relation})`),
    verdict:
      related.total === exact
        ? "sin expansión (conservador)"
        : synonymOnly > 0
          ? "aporta resultados por sinónimo"
          : "ampliación marginal",
  };
});

const report = {
  generated: new Date().toISOString(),
  version: "rv1909",
  queryCount: QUERIES.length,
  queries: results,
  positives,
  negatives,
  usefulness,
  summary: {
    positivesPassed: positives.filter((p) => p.passed).length,
    positivesTotal: positives.length,
    negativesPassed: negatives.filter((n) => n.passed).length,
    negativesTotal: negatives.length,
    relatedExpandedQueries: usefulness.filter((u) => u.related > u.exact).length,
    broadExpandedQueries: usefulness.filter((u) => u.broad > u.exact).length,
  },
};

const outJson = path.join(ROOT, "docs", "linguistic-corpus.json");
writeFileSync(outJson, JSON.stringify(report, null, 2));

/* ---------- Markdown ---------- */
const lines = [];
lines.push("# Corpus de pruebas lingüísticas y relevancia");
lines.push("");
lines.push(`Generado: ${report.generated} · versión: RV1909 · consultas: ${report.queryCount}`);
lines.push("");
lines.push("Reproducir con `npm run evaluate:linguistic`. Detalle completo en `docs/linguistic-corpus.json`.");
lines.push("");
lines.push("## Resumen");
lines.push("");
lines.push(`- Casos positivos superados: ${report.summary.positivesPassed}/${report.summary.positivesTotal}`);
lines.push(`- Casos negativos superados: ${report.summary.negativesPassed}/${report.summary.negativesTotal}`);
lines.push(`- Consultas con resultados añadidos en modo relacionado: ${report.summary.relatedExpandedQueries}/${QUERIES.length}`);
lines.push(`- Consultas con resultados añadidos en modo amplio: ${report.summary.broadExpandedQueries}/${QUERIES.length}`);
lines.push("");
lines.push("## Resultados por consulta");
lines.push("");
lines.push("| Consulta | Grupo | Exacta | Relacionada | Amplia | Sinónimos usados | Familia usada | Valoración |");
lines.push("| --- | --- | ---: | ---: | ---: | --- | --- | --- |");
for (const u of usefulness) {
  lines.push(
    `| ${u.query} | ${results.find((r) => r.query === u.query)?.group} | ${u.exact} | ${u.related} | ${u.broad} | ${u.relatedExpansion.join(", ") || "—"} | ${u.broadExpansion.slice(0, 8).join(", ") || "—"}${u.broadExpansion.length > 8 ? "…" : ""} | ${u.verdict} |`
  );
}
lines.push("");
lines.push("## Casos positivos (recuperar sin la palabra original)");
lines.push("");
for (const p of positives) {
  lines.push(
    `- ${p.passed ? "PASA" : "FALLA"} · «${p.query}» (${p.mode}) → ${p.expectSynonym ? `sinónimo ${p.expectSynonym}` : `relación ${p.expectRelation}`}; resultados sin la palabra original: ${p.resultsWithoutOriginal}${p.sampleRefs.length ? ` (${p.sampleRefs.join("; ")})` : ""}`
  );
}
lines.push("");
lines.push("## Casos negativos (asociaciones que no deben expandirse)");
lines.push("");
for (const n of negatives) {
  lines.push(
    `- ${n.passed ? "PASA" : "FALLA"} · «${n.query}» (${n.mode}) · prohibido: ${(n.forbiddenSynonyms || n.forbiddenDerivations).join(", ")} · motivo: ${n.reason}. Aplicados: ${(n.appliedRelated.length ? n.appliedRelated : n.appliedFamily).join(", ") || "ninguno"}`
  );
}
lines.push("");
lines.push("## Diagnóstico por consulta (extracto)");
lines.push("");
for (const r of results) {
  const rel = r.modes.related;
  const broad = r.modes.broad;
  lines.push(`### ${r.query}`);
  lines.push(`- Relacionada (${rel.total} resultados): ${rel.notes.join(" ")}`);
  lines.push(`- Amplia (${broad.total} resultados): ${broad.notes.join(" ")}`);
  lines.push("");
}
writeFileSync(path.join(ROOT, "docs", "linguistic-corpus.md"), lines.join("\n"));

console.log("Evaluación de corpus terminada:");
console.log(`  positivos ${report.summary.positivesPassed}/${report.summary.positivesTotal}, negativos ${report.summary.negativesPassed}/${report.summary.negativesTotal}`);
console.log(`  relacionada expande ${report.summary.relatedExpandedQueries}/${QUERIES.length}, amplia expande ${report.summary.broadExpandedQueries}/${QUERIES.length}`);
console.log("  informes: docs/linguistic-corpus.json, docs/linguistic-corpus.md");
