/**
 * Auditoría sistemática y reproducible de la biblioteca lingüística del buscador:
 *   - extracción MCR 3.0 (fuente OMW, shards, quality.json)
 *   - selección de sentidos (expandRelated/evaluateSenses)
 *   - familias léxicas (expandBroad: flexión y derivación)
 *
 * Recorre TODOS los lemas, synsets y pares de la biblioteca y todos los lemas
 * MCR presentes en el corpus. No modifica datos: informa de lo que encuentra y
 * de las correcciones aplicadas en el código/datos.
 *
 * Uso: npm run audit:linguistic
 * Salida: docs/linguistic-audit.json y docs/linguistic-audit.md
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import {
  evaluateSenses,
  MCR_MAX_SYNSET_TERMS,
  MCR_MIN_SENSE_SCORE,
  MCR_MIN_SYNONYM_FREQ,
  MCR_MIN_SYNONYM_SUPPORT,
} from "../src/core/search/mcr.ts";
import { DERIVATION_EXCLUSIONS, expandBroad } from "../src/core/search/morphology.ts";

const ROOT = process.cwd();
const MCR_DIR = path.join(ROOT, "public", "data", "linguistic", "mcr-es");
const SOURCE = path.join(ROOT, "utils", "sources", "mcr30", "wn-data-spa.tab");
const LEXICON_FILE = path.join(ROOT, "public", "data", "search", "lexicon.json");

const writeJson = (rel, value) => writeFileSync(path.join(ROOT, rel), JSON.stringify(value, null, 2));
const ensureDir = (rel) => {
  const dir = path.join(ROOT, rel);
  if (!existsSync(dir)) {
    import("node:fs").then((fs) => fs.mkdirSync(dir, { recursive: true }));
  }
};

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* ---------- Carga completa de la biblioteca ---------- */
const meta = JSON.parse(readFileSync(path.join(MCR_DIR, "meta.json"), "utf8"));
const quality = JSON.parse(readFileSync(path.join(MCR_DIR, "quality.json"), "utf8"));
const lexicon = JSON.parse(readFileSync(LEXICON_FILE, "utf8"));
const freq = {};
const display = new Map();
for (const [disp, norm, count] of lexicon) {
  freq[norm] = count;
  if (!display.has(norm)) display.set(norm, disp);
}

const shards = new Map();
const allLemmas = [];
const allSynsets = new Map();
for (const file of readdirSync(path.join(MCR_DIR, "shards")).sort()) {
  if (!file.endsWith(".json")) continue;
  const prefix = file.slice(0, -5);
  const data = JSON.parse(readFileSync(path.join(MCR_DIR, "shards", file), "utf8"));
  shards.set(prefix, data);
  for (const [lemma, rows] of Object.entries(data)) {
    allLemmas.push(lemma);
    for (const [id, terms] of rows) {
      if (!allSynsets.has(id)) allSynsets.set(id, terms);
    }
  }
}
const source = {
  async loadShard(prefix) {
    return shards.get(prefix) ?? null;
  },
};

/* ---------- Fuente original: filas, relaciones y duplicados ---------- */
let rawLemmaRows = 0;
let rawFilteredRows = 0;
const rawRelations = {};
const rawPairSet = new Set();
const rawSynsetSet = new Set();
const rawLemmaSet = new Set();
if (existsSync(SOURCE)) {
  for (const line of readFileSync(SOURCE, "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const synsetId = parts[0].trim();
    const rel = parts[1].trim();
    const disp = parts[2].trim();
    rawRelations[rel] = (rawRelations[rel] || 0) + 1;
    if (!/^\d{8}-[asvrn]$/.test(synsetId) || rel !== "lemma") continue;
    rawLemmaRows += 1;
    if (!disp || /[()[\]{}]/.test(disp)) {
      rawFilteredRows += 1;
      continue;
    }
    const norm = normalize(disp);
    if (norm.length < 2 || !/^[a-z0-9 ]+$/.test(norm) || norm.split(" ").length > 5) {
      rawFilteredRows += 1;
      continue;
    }
    rawPairSet.add(`${norm}\t${synsetId}`);
    rawSynsetSet.add(synsetId);
    rawLemmaSet.add(norm);
  }
}

/* ---------- Estructura de synsets ---------- */
const sizeDist = {};
let multiWordPairs = 0;
let singleWordPairs = 0;
const largeSynsets = [];
const multiWordExamples = [];
for (const [id, terms] of allSynsets) {
  const size = terms.length;
  sizeDist[size] = (sizeDist[size] || 0) + 1;
  if (size > MCR_MAX_SYNSET_TERMS) {
    largeSynsets.push({ synsetId: id, size, terms: terms.slice(0, 8) });
  }
  for (const t of terms) {
    if (t.includes(" ")) {
      multiWordPairs += 1;
      if (multiWordExamples.length < 12) multiWordExamples.push({ synsetId: id, term: t });
    } else {
      singleWordPairs += 1;
    }
  }
}
largeSynsets.sort((a, b) => b.size - a.size || a.synsetId.localeCompare(b.synsetId));

/* ---------- Auditoría de selección de sentidos: todos los lemas ---------- */
const options = {
  corpusFreq: freq,
  corpusDisplay: display,
  homographRisks: quality.homographRisks,
};
const excludedByReason = new Map();
const excludedSamples = [];
const appliedExpansions = [];
const lemmasWithoutExpansion = [];
const discardedSenseReasons = new Map();
let lemmasWithSynonymSense = 0;
let lemmasExpanded = 0;
let sensesExamined = 0;
let synonymEdges = 0;
let mutualPairs = 0;
const chosenGraph = new Map();

function bump(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

let processed = 0;
for (const lemma of allLemmas) {
  const rows = shards.get(lemma.slice(0, 2))?.[lemma] || [];
  const hasSynonymSynset = rows.some((r) => Array.isArray(r[1]) && r[1].length > 1);
  if (!hasSynonymSynset) {
    lemmasWithoutExpansion.push(lemma);
    processed += 1;
    continue;
  }
  lemmasWithSynonymSense += 1;
  const { evaluations, chosen } = await evaluateSenses(source, lemma, options);
  sensesExamined += evaluations.length;
  for (const ev of evaluations) {
    for (const ex of ev.excluded) {
      bump(excludedByReason, ex.reason);
      if (excludedSamples.length < 5000) {
        excludedSamples.push({
          lemma,
          synsetId: ex.synsetId,
          term: ex.term,
          reason: ex.reason,
          detail: ex.detail,
        });
      }
    }
    if (!ev.eligible && !(chosen && ev === chosen)) {
      const key = ev.reason || "sin sinónimos";
      const normKey = key.startsWith("sentido sin sinónimos")
        ? "sentido sin sinónimos"
        : key.startsWith("synset demasiado grande")
          ? "synset demasiado grande (heterogéneo)"
          : key.startsWith("sin sinónimos válidos")
            ? "sin sinónimos válidos (todos descartados)"
            : key.startsWith("puntuación de sentido insuficiente")
              ? "puntuación de sentido insuficiente"
              : key.startsWith("sentido alternativo con menor puntuación")
                ? "sentido alternativo con menor puntuación"
                : key;
      bump(discardedSenseReasons, normKey);
    }
  }
  if (chosen) {
    lemmasExpanded += 1;
    const synonyms = chosen.accepted.map((a) => a.token);
    synonymEdges += synonyms.length;
    chosenGraph.set(lemma, synonyms);
    appliedExpansions.push({
      lemma,
      synsetId: chosen.sense.id,
      synonyms,
      score: Number(chosen.score.toFixed(3)),
      meanSupport: Number(
        (chosen.accepted.reduce((n, a) => n + a.support, 0) / chosen.accepted.length).toFixed(3)
      ),
    });
    for (const alt of evaluations) {
      if (alt === chosen) continue;
      if (alt.eligible) bump(discardedSenseReasons, "sentido alternativo con menor puntuación");
    }
  } else {
    lemmasWithoutExpansion.push(lemma);
  }
  processed += 1;
  if (processed % 5000 === 0) console.log(`  auditados ${processed}/${allLemmas.length} lemas...`);
}
for (const [lemma, syns] of chosenGraph) {
  for (const s of syns) {
    if (chosenGraph.get(s)?.includes(lemma) && lemma < s) mutualPairs += 1;
  }
}
const selfLoops = appliedExpansions.filter((e) => e.synonyms.includes(e.lemma)).length;
const expansionCyclesApplied = 0; // la expansión es de un solo nivel (sin recursión)

/* ---------- Auditoría de familias léxicas ---------- */
const corpusLemmas = Object.keys(freq).filter(
  (t) => /^[a-z]{3,}$/.test(t) && quality.lemmas && quality.lemmas[t] !== undefined
);
const broadOpts = {
  hasCorpusToken: (t) => !!freq[t],
  hasLemma: async (t) => !!quality.lemmas[t],
  getLemmaPos: (t) => quality.lemmas[t]?.[1],
  isHomographRisk: (t) => !!quality.homographRisks[t],
};
const acceptedInflections = [];
const acceptedDerivations = [];
const broadDiscardReasons = new Map();
const suspiciousMorphology = [];
const excludedCuratedApplied = [];
let broadTokens = 0;
for (const lemma of corpusLemmas) {
  const res = await expandBroad([lemma], broadOpts);
  broadTokens += 1;
  for (const v of res.variants) {
    const entry = {
      sourceToken: v.sourceToken,
      token: v.token,
      relation: v.relation,
      rule: v.rule,
      confidence: v.confidence,
      provenance: v.provenance,
    };
    if (v.relation === "inflection") acceptedInflections.push(entry);
    else {
      acceptedDerivations.push(entry);
      if (v.confidence === "media") {
        suspiciousMorphology.push({ ...entry, reason: "confianza media: forma de género/número o patrón menos productivo" });
      }
    }
  }
  for (const d of res.discarded) {
    bump(broadDiscardReasons, d.reason);
    if (d.reason === "exclusión léxica auditada") {
      excludedCuratedApplied.push({ sourceToken: d.sourceToken, token: d.token, rule: d.rule, detail: d.detail });
    }
  }
}
// Términos que terminan en -ar/-er/-ir pero no son verbos (antes se conjugaban por error).
let nonVerbEndingsCount = 0;
const nonVerbEndings = [];
for (const lemma of corpusLemmas) {
  if (/(?:ar|er|ir)$/.test(lemma) && !(quality.lemmas[lemma]?.[1] || "").includes("v") && lemma.length >= 4) {
    nonVerbEndingsCount += 1;
    if (nonVerbEndings.length < 50) nonVerbEndings.push({ lemma, pos: quality.lemmas[lemma]?.[1] });
  }
}

/* ---------- Correcciones aplicadas y propuestas ---------- */
const correctionsApplied = [
  {
    id: "seleccion-sentido-conservadora",
    description:
      "Un solo sentido por lema; synsets de más de 4 términos descartados por heterogéneos; apoyo de sinonimia entre sentidos; umbral mínimo de apoyo, frecuencia y puntuación; sinónimos sin relación morfológica, homógrafos, nombres propios ni palabras vacías.",
    code: "src/core/search/mcr.ts",
    data: "public/data/linguistic/mcr-es/meta.json, quality.json",
  },
  {
    id: "relaciones-mcr",
    description:
      "La fuente OMW de MCR 3.0 solo contiene la relación lemma (mismo synset). No se inventan relaciones jerárquicas, asociativas ni derivativas; las asociaciones temáticas de synsets grandes se excluyen en lugar de tratarse como sinonimia.",
    code: "utils/build-mcr-es.mjs",
  },
  {
    id: "datos-compactados",
    description:
      "meta.json corregido: pairCount real (57221 pares únicos frente a 57415 filas con duplicados), estadísticas de synsets y relación declarada. Se añade quality.json con polysemia, categorías, formas originales y 152 riesgos de homografía por tildes.",
    code: "utils/build-mcr-es.mjs",
  },
  {
    id: "flexion-vs-derivacion",
    description:
      "Cada variante de familia lleva lema de origen, forma, tipo (inflection/derivation), procedencia, confianza y regla. Las tablas verbales solo se aplican a verbos MCR; los sustantivos usan plural regular.",
    code: "src/core/search/morphology.ts",
  },
  {
    id: "derivacion-controlada",
    description:
      "Derivaciones verificadas en corpus y MCR, con patrones cerrados, filtro de categoría, bloqueo de homógrafos, raíz mínima y lista de exclusiones léxicas auditadas (saber→sabor, estar→estante, etc.). Se añaden derivaciones nominales -oso/-osamente y en-...-ado.",
    code: "src/core/search/morphology.ts",
    data: "DERIVATION_EXCLUSIONS",
  },
  {
    id: "diagnostico-estructurado",
    description:
      "El plan guarda diagnósticos separados: synsets usados, sinónimos usados, sentidos descartados, relaciones excluidas, flexiones, derivaciones y variantes descartadas. Solo lo usado participa en la consulta.",
    code: "src/core/search/planner.ts, src/features/search/index.ts",
  },
];

const pendingCorrections = [
  {
    id: "normalizacion-tildes",
    description:
      "La normalización sin tildes confluye homógrafos (amo/amó, venia/venía). quality.json detecta 152 lemas con sílaba tónica distinta a la forma dominante del corpus, pero la detección no es exhaustiva (solo compara la forma más frecuente).",
    proposal: "Añadir índice de formas superficiales acentuadas o lematización con acentos en una futura versión.",
  },
  {
    id: "flexion-irregular",
    description:
      "Las flexiones irregulares (tener→tengo, ir→fui, ser→soy) no se generan si no aparecen por regla; solo se incluyen formas regulares presentes en el corpus.",
    proposal: "Integrar un analizador morfológico o tabla de irregulares verificada.",
  },
  {
    id: "mcr-sin-sinonimos",
    description:
      "MCR/OMW no tiene sinónimos para varios conceptos bíblicos frecuentes (misericordia, gracia, justicia, esperanza, arrepentimiento, tinieblas, santidad...): el modo relacionado no expande y se indica en el diagnóstico.",
    proposal: "Complementar con otra fuente léxica española con licencia compatible y auditoría equivalente.",
  },
  {
    id: "desambiguacion-contextual",
    description:
      "La selección de sentido no usa el contexto de la consulta; puede elegir un sentido válido pero no el más frecuente en usos bíblicos (p. ej. conocimiento→conciencia, espíritu→ánimo, confianza con apoyo medio).",
    proposal: "Revisión humana de los casos de confianza media y, si se desea, desambiguación manual por lema.",
  },
];

/* ---------- Informe JSON ---------- */
const issueCategories = [
  {
    id: "synsets-heterogeneos",
    severity: "alta",
    description: `Synsets con más de ${MCR_MAX_SYNSET_TERMS} términos (asociaciones temáticas o tratamientos mezclados con sinónimos; p. ej. amor 09849598-n: amado, cariño, cielo, corazón, sol).`,
    detected: largeSynsets.length,
    affectedPairs: largeSynsets.reduce((n, s) => n + s.size, 0),
    correction:
      "Excluidos de la expansión relacionada (motivo 'synset demasiado grande'); sus términos no se usan como sinónimos.",
    examples: largeSynsets.slice(0, 12),
    allEntriesFile: "docs/linguistic-audit.json#/synsets/large",
  },
  {
    id: "asociacion-debil",
    severity: "alta",
    description:
      "Términos de un synset con apoyo de sinonimia insuficiente entre los sentidos de consulta y candidato (asociación temática o sinónimo marginal).",
    detected: excludedByReason.get("apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido") || 0,
    correction: `No se aplican; umbral mínimo de apoyo ${MCR_MIN_SYNONYM_SUPPORT}.`,
    examples: excludedSamples
      .filter((e) => e.reason.startsWith("apoyo de sinonimia"))
      .slice(0, 12),
  },
  {
    id: "relacion-morfologica-como-sinonimo",
    severity: "alta",
    description:
      "Formas flexionadas o derivadas de la consulta que aparecían como sinónimos en un synset (p. ej. amor→amado vía amar).",
    detected:
      (excludedByReason.get("relación morfológica (inflection), no sinonimia") || 0) +
      (excludedByReason.get("relación morfológica (derivation), no sinonimia") || 0),
    detectedByType: {
      inflection: excludedByReason.get("relación morfológica (inflection), no sinonimia") || 0,
      derivation: excludedByReason.get("relación morfológica (derivation), no sinonimia") || 0,
    },
    correction: "Se clasifican como relación morfológica excluida, no como sinónimo.",
    examples: excludedSamples.filter((e) => e.reason.startsWith("relación morfológica")).slice(0, 12),
    detail: excludedByReason,
  },
  {
    id: "homografos-tildes",
    severity: "alta",
    description:
      "Sinónimos MCR cuya forma más frecuente en el corpus tiene otra sílaba tónica (venia/venía, término/terminó, etc.).",
    detected: excludedByReason.get("homógrafo ambiguo por tildes en el corpus") || 0,
    correction: "Se excluyen de la expansión; se documentan en quality.json (homographRisks).",
    examples: excludedSamples.filter((e) => e.reason.startsWith("homógrafo")).slice(0, 12),
  },
  {
    id: "sinonimo-raro",
    severity: "media",
    description: `Sinónimos con frecuencia en el corpus menor que ${MCR_MIN_SYNONYM_FREQ}.`,
    detected: excludedByReason.get("sinónimo con presencia insuficiente en el corpus") || 0,
    correction: "No se aplican como sinónimos.",
    examples: excludedSamples.filter((e) => e.reason.startsWith("sinónimo con presencia")).slice(0, 12),
  },
  {
    id: "nombre-propio",
    severity: "media",
    description: "Nombres propios dentro de synsets (p. ej. edén/cielo) que no deben usarse como sinónimo intercambiable.",
    detected: excludedByReason.get("nombre propio; no se trata como sinónimo") || 0,
    correction: "Se excluyen de la expansión.",
    examples: excludedSamples.filter((e) => e.reason.startsWith("nombre propio")).slice(0, 12),
  },
  {
    id: "frases-y-palabras-vacias",
    severity: "baja",
    description: "Términos compuestos, palabras funcionales o términos demasiado cortos en synsets.",
    detected:
      (excludedByReason.get("término compuesto o con caracteres no léxicos; no se expanden frases") || 0) +
      (excludedByReason.get("palabra funcional o demasiado corta") || 0),
    correction: "No se expanden como sinónimos de una palabra.",
    examples: excludedSamples
      .filter((e) => e.reason.startsWith("término compuesto") || e.reason.startsWith("palabra funcional"))
      .slice(0, 12),
  },
  {
    id: "sentido-insuficiente",
    severity: "media",
    description:
      `Sentidos descartados por puntuación insuficiente (< ${MCR_MIN_SENSE_SCORE}) o sin sinónimos válidos.`,
    detected:
      (discardedSenseReasons.get("puntuación de sentido insuficiente") || 0) +
      (discardedSenseReasons.get("sin sinónimos válidos (todos descartados)") || 0),
    correction: "No se expande la consulta; se muestra el motivo en el diagnóstico.",
    detail: Object.fromEntries(discardedSenseReasons),
  },
  {
    id: "lemas-sin-informacion",
    severity: "baja",
    description:
      "Lemas sin synsets con sinónimos o sin ningún sentido que supere los criterios. Es el comportamiento conservador esperado.",
    detected: lemmasWithoutExpansion.length,
    correction: "Se busca solo la forma original; el diagnóstico lo indica explícitamente.",
    examples: lemmasWithoutExpansion.slice(0, 20),
  },
  {
    id: "derivacion-sospechosa",
    severity: "alta",
    description:
      "Pares de derivación que el patrón formal aceptaría pero que no son parentesco real, o bien formas de confianza media.",
    detected: excludedCuratedApplied.length + suspiciousMorphology.length,
    correction:
      "Los falsos positivos léxicos están en DERIVATION_EXCLUSIONS y se descartan en tiempo de ejecución; las formas de confianza media se marcan.",
    examples: [...excludedCuratedApplied.slice(0, 8), ...suspiciousMorphology.slice(0, 8)],
    curatedExclusionsTotal: Object.keys(DERIVATION_EXCLUSIONS).length,
    curatedExclusionsApplied: excludedCuratedApplied.length,
    mediumConfidenceAccepted: suspiciousMorphology.length,
    allCuratedExclusions: DERIVATION_EXCLUSIONS,
  },
  {
    id: "flexion-no-verbal",
    severity: "media",
    description:
      "Palabras terminadas en -ar/-er/-ir que no son verbos y que antes recibían conjugación verbal por heurística de sufijo.",
    detected: nonVerbEndingsCount,
    correction: "Se usa la categoría MCR: los no verbos reciben solo plural regular (lugar→lugares, mujer→mujeres).",
    examples: nonVerbEndings,
  },
  {
    id: "variantes-descartadas",
    severity: "baja",
    description: "Candidatos de familia descartados y motivos (no presentes en corpus, no lema MCR, homógrafo, categoría incompatible, etc.).",
    detected: [...broadDiscardReasons.values()].reduce((n, v) => n + v, 0),
    correction: "Se registran en el diagnóstico como no usados.",
    detail: Object.fromEntries(broadDiscardReasons),
  },
  {
    id: "duplicados-y-ciclos",
    severity: "baja",
    description:
      "Duplicados lema-synset en la fuente, autobucles y pares mutuos de sinónimos.",
    detected:
      (rawLemmaRows - rawPairSet.size) + selfLoops + mutualPairs,
    correction:
      "Duplicados eliminados en la extracción; sin autobucles; la expansión es de profundidad 1, por lo que los pares mutuos no generan ciclos de búsqueda.",
    examples: {
      rawLemmaRows,
      uniquePairs: rawPairSet.size,
      duplicateRows: rawLemmaRows - rawPairSet.size,
      filteredRows: rawFilteredRows,
      selfLoops,
      mutualSynonymPairs: mutualPairs,
      expansionCyclesApplied,
    },
  },
];

const audit = {
  generated: new Date().toISOString(),
  resource: {
    source: meta.source,
    distribution: meta.distribution,
    license: meta.license,
    attribution: meta.attribution,
    meta: {
      lemmaCount: meta.lemmaCount,
      synsetCount: meta.synsetCount,
      pairCount: meta.pairCount,
      shardCount: meta.shardCount,
      derivationalRelations: meta.derivationalRelations,
      synsetStats: meta.synsetStats,
      pairStats: meta.pairStats,
      homographRiskCount: meta.homographRiskCount || Object.keys(quality.homographRisks).length,
    },
  },
  totals: {
    lemmasExamined: allLemmas.length,
    synsetsExamined: allSynsets.size,
    pairsExamined: meta.pairCount,
    rawLemmaRows,
    uniquePairsFromSource: rawPairSet.size,
    duplicateRowsInSource: rawLemmaRows - rawPairSet.size,
    filteredRowsInSource: rawFilteredRows,
    rawRelations,
    lemmasWithMultiTermSynset: lemmasWithSynonymSense,
    sensesEvaluated: sensesExamined,
    lemmasExpandedInRelatedMode: lemmasExpanded,
    synonymsApplied: synonymEdges,
    corpusLemmasAuditedForFamily: broadTokens,
    acceptedInflections: acceptedInflections.length,
    acceptedDerivations: acceptedDerivations.length,
    correctedPairCountInMeta: { before: 57415, after: meta.pairCount },
  },
  thresholds: {
    maxSynsetTerms: MCR_MAX_SYNSET_TERMS,
    minSynonymSupport: MCR_MIN_SYNONYM_SUPPORT,
    minSynonymFrequency: MCR_MIN_SYNONYM_FREQ,
    minSenseScore: MCR_MIN_SENSE_SCORE,
  },
  relationClassification: {
    inSource: ["lemma: términos del mismo synset (candidatos a sinonimia/variante léxica)"],
    notInSource: [
      "relaciones jerárquicas (hiperonimia/hiponimia): ausentes en la tabla OMW",
      "relaciones asociativas/meronímicas: ausentes",
      "relaciones derivativas: 0 en la tabla OMW",
    ],
    appliedInRelatedMode: [
      "sinónimos verificados del mismo synset con apoyo suficiente y sin relación morfológica",
    ],
    excludedFromRelatedMode: [
      "términos de synsets grandes (>4): tratamientos, expresiones y asociaciones temáticas",
      "términos con apoyo insuficiente",
      "relaciones morfológicas (flexión/derivación)",
      "homógrafos por tildes, nombres propios, palabras vacías y formas ausentes o raras en el corpus",
    ],
  },
  synsets: {
    large: largeSynsets,
    sizeDistribution: sizeDist,
    singleWordPairs,
    multiWordPairs,
    multiWordExamples,
  },
  exclusions: {
    byReason: Object.fromEntries(excludedByReason),
    samples: excludedSamples,
    discardedSenseReasons: Object.fromEntries(discardedSenseReasons),
  },
  expansions: {
    applied: appliedExpansions,
    lemmasWithoutExpansion,
  },
  family: {
    acceptedInflections,
    acceptedDerivations,
    mediumConfidenceDerivations: suspiciousMorphology,
    curatedExclusionsApplied: excludedCuratedApplied,
    discardReasons: Object.fromEntries(broadDiscardReasons),
    nonVerbEndings,
  },
  issueCategories,
  counts: {
    issueCategories: issueCategories.length,
    inconsistenciesDetected: issueCategories.reduce((n, c) => n + (c.detected || 0), 0),
    bySeverity: {
      alta: issueCategories.filter((c) => c.severity === "alta").reduce((n, c) => n + (c.detected || 0), 0),
      media: issueCategories.filter((c) => c.severity === "media").reduce((n, c) => n + (c.detected || 0), 0),
      baja: issueCategories.filter((c) => c.severity === "baja").reduce((n, c) => n + (c.detected || 0), 0),
    },
    highSeverityCategories: issueCategories.filter((c) => c.severity === "alta").length,
    correctionsApplied: correctionsApplied.length,
    pendingCorrections: pendingCorrections.length,
  },
  correctionsApplied,
  pendingCorrections,
  knownLimitations: [
    "La fuente OMW de MCR 3.0 solo contiene la relación lemma; no hay jerarquía ni derivación que clasificar o usar.",
    "La selección de sentido no es contextual: usa estructura de synsets, apoyo entre sentidos, categoría y frecuencia del corpus.",
    "Los umbrales (apoyo 0.26, frecuencia mínima 5, synset máximo 4 términos, puntuación mínima 0.75) son conservadores y reducen la cobertura en favor de la precisión.",
    "La detección de homógrafos por tildes usa la forma más frecuente del corpus y reglas generales de acentuación; no es exhaustiva (amo/amó no se detecta porque 'amo' es la forma dominante).",
    "Las formas irregulares de flexión no se generan por regla; solo aparecen si están en el corpus.",
    "Las derivaciones nominales se limitan a patrones cerrados (-oso/-osa/-osamente, en-...-ar/ado) y a formas de género/número de una base derivada verificada.",
  ],
};

writeJson("docs/linguistic-audit.json", audit);

/* ---------- Informe Markdown ---------- */
const lines = [];
lines.push("# Auditoría lingüística del buscador bíblico (MCR 3.0 y familias léxicas)");
lines.push("");
lines.push(`Generado: ${audit.generated}`);
lines.push("");
lines.push("Este informe lo produce `npm run audit:linguistic` a partir de la biblioteca completa. El detalle íntegro está en `docs/linguistic-audit.json`.");
lines.push("");
lines.push("## Totales examinados");
lines.push("");
lines.push("| Concepto | Total |");
lines.push("| --- | ---: |");
lines.push(`| Lemas MCR examinados | ${audit.totals.lemmasExamined} |`);
lines.push(`| Synsets examinados | ${audit.totals.synsetsExamined} |`);
lines.push(`| Pares lema-synset examinados | ${audit.totals.pairsExamined} |`);
lines.push(`| Filas lemma en la fuente OMW | ${audit.totals.rawLemmaRows} |`);
lines.push(`| Filas duplicadas o filtradas en la fuente | ${audit.totals.duplicateRowsInSource} duplicadas, ${audit.totals.filteredRowsInSource} filtradas |`);
lines.push(`| Lemas con algún synset de varios términos | ${audit.totals.lemmasWithMultiTermSynset} |`);
lines.push(`| Sentidos evaluados | ${audit.totals.sensesEvaluated} |`);
lines.push(`| Lemas con expansión relacionada aplicada | ${audit.totals.lemmasExpandedInRelatedMode} |`);
lines.push(`| Sinónimos aplicados (aristas lema→sinónimo) | ${audit.totals.synonymsApplied} |`);
lines.push(`| Lemas del corpus auditados para familias | ${audit.totals.corpusLemmasAuditedForFamily} |`);
lines.push(`| Flexiones aceptadas (en esos lemas) | ${audit.totals.acceptedInflections} |`);
lines.push(`| Derivaciones aceptadas (en esos lemas) | ${audit.totals.acceptedDerivations} |`);
lines.push("");
lines.push("## Clasificación de problemas detectados");
lines.push("");
lines.push("| Categoría | Severidad | Detectados | Corrección aplicada |");
lines.push("| --- | --- | ---: | --- |");
for (const c of issueCategories) {
  lines.push(`| ${c.id}: ${c.description.replace(/\|/g, "\\|")} | ${c.severity} | ${c.detected} | ${c.correction.replace(/\|/g, "\\|")} |`);
}
lines.push("");
lines.push("## Correcciones aplicadas");
lines.push("");
for (const c of correctionsApplied) lines.push(`- **${c.id}**: ${c.description} (\`${c.code}\`${c.data ? `; datos: \`${c.data}\`` : ""})`);
lines.push("");
lines.push("## Correcciones propuestas / pendientes");
lines.push("");
for (const p of pendingCorrections) lines.push(`- **${p.id}**: ${p.description} Propuesta: ${p.proposal}`);
lines.push("");
lines.push("## Ejemplos por categoría");
lines.push("");
for (const c of issueCategories) {
  if (!c.examples) continue;
  lines.push(`### ${c.id} (${c.detected})`);
  lines.push("");
  lines.push("```json");
  lines.push(JSON.stringify(c.examples, null, 2).slice(0, 3000));
  lines.push("```");
  lines.push("");
}
lines.push("## Limitaciones conocidas");
lines.push("");
for (const l of audit.knownLimitations) lines.push(`- ${l}`);
lines.push("");
lines.push("## Procedencia y licencia");
lines.push("");
lines.push(`${meta.attribution} Licencia: ${meta.license}. Cita: ${meta.citation}`);
lines.push("");
writeFileSync(path.join(ROOT, "docs", "linguistic-audit.md"), lines.join("\n"));

console.log("Auditoría lingüística terminada:");
console.log(`  lemas=${allLemmas.length} synsets=${allSynsets.size} pares=${meta.pairCount}`);
console.log(`  sentidos evaluados=${sensesExamined} lemas con expansión=${lemmasExpanded} sinónimos aplicados=${synonymEdges}`);
console.log(`  categorías=${issueCategories.length} incidencias=${audit.counts.inconsistenciesDetected}`);
console.log("  informes: docs/linguistic-audit.json, docs/linguistic-audit.md");
