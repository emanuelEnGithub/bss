/**
 * Expansión relacionada con MCR 3.0 (datos españoles, CC BY 3.0).
 *
 * La fuente OMW de MCR solo aporta la relación `lemma` (términos del mismo
 * synset). Esa relación mezcla sinónimos, variantes y, en synsets grandes,
 * expresiones y tratamientos; por eso la expansión aplica controles:
 *
 * - Solo términos de un solo elemento del mismo synset (nunca frases).
 * - Selección conservadora de UN sentido por lema:
 *   · synsets de hasta 4 términos (los grandes se consideran heterogéneos);
 *   · apoyo de sinonimia = media geométrica de la proporción de sentidos
 *     compartidos entre consulta y candidato (evita elegir un sentido solo
 *     porque sus palabras son frecuentes);
 *   · el candidato debe ser sinónimo real: no flexión/derivación de la
 *     consulta, no homógrafo por tildes, no nombre propio, no palabra vacía;
 *   · presencia mínima en el corpus;
 *   · puntuación = apoyo medio × log(1 + frecuencia de los sinónimos).
 * - Si ningún sentido supera el umbral, no se expande (se informa el motivo).
 * - Los sentidos alternativos se evalúan y se devuelven con su motivo de
 *   descarte; nunca se fusionan sus términos con el sentido elegido.
 * - Sin expansión recursiva.
 */
import { invPrefix, normalizeQuery, tokenizeNormalized } from "./text.ts";
import { fragmentTokens, STOPWORDS_ES } from "./phrase.ts";
import {
  derivationCandidates,
  inflectionCandidates,
  nominalDerivationCandidates,
  relatedBridgeCandidates,
  verbLemmasForForm,
  type BroadExpansionOptions,
} from "./morphology.ts";

export interface McrSynset {
  id: string;
  terms: string[];
}

/** shard: lema normalizado -> [[idSynset, términos...], ...] */
export type McrShard = Record<string, [string, string[]][]>;

export interface McrSource {
  loadShard: (prefix: string) => Promise<McrShard | null>;
}

export interface HomographRisk {
  mcr: string;
  corpus: string;
}

/** Calidad léxica generada por utils/build-mcr-es.mjs (opcional en pruebas). */
export interface McrQualityData {
  homographRisks?: Record<string, HomographRisk>;
  lemmas?: Record<string, { poly?: number; pos?: string; display?: string } | [number, string, string]>;
}

export const MCR_MAX_SYNONYMS_PER_SENSE = 8;
export const MCR_MAX_SYNSET_TERMS = 4;
export const MCR_MIN_SYNONYM_FREQ = 5;
export const MCR_MIN_SYNONYM_SUPPORT = 0.26;
export const MCR_MIN_SENSE_SCORE = 0.75;

export function mcrPrefix(term: string): string {
  return invPrefix(normalizeQuery(term));
}

/** Recupera los synsets reales de un lema normalizado. */
export async function lookupMcrSenses(source: McrSource, term: string): Promise<McrSynset[]> {
  const norm = normalizeQuery(term);
  if (!norm) return [];
  const shard = await source.loadShard(mcrPrefix(norm));
  if (!shard) return [];
  const raw = shard[norm];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((row) => Array.isArray(row) && typeof row[0] === "string" && Array.isArray(row[1]))
    .map((row) => ({
      id: row[0],
      terms: [...new Set(row[1].map((t) => normalizeQuery(String(t))).filter(Boolean))],
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export interface RelatedTerm {
  token: string;
  kind: "original" | "synonym" | "family";
  sourceToken?: string;
  synsetId?: string;
  relation?: "inflection" | "derivation";
  rule?: string;
  provenance?: string;
  support?: number;
  confidence?: "alta" | "media";
}

export interface ExcludedRelation {
  term: string;
  synsetId?: string;
  reason: string;
  detail?: string;
}

export interface RelatedSenseInfo {
  term: string;
  synsetId: string;
  terms: string[];
  alternatives: string[];
  used: boolean;
  /** Sinónimos aceptados de este sentido (solo si es el elegido). */
  synonyms?: { token: string; support: number; frequency: number }[];
  /** Términos examinados y descartados, con motivo. */
  excluded?: ExcludedRelation[];
  /** Puntuación de calidad del sentido (apoyo × frecuencia). */
  score?: number;
  /** Motivo por el que el sentido no se aplica. */
  reason?: string;
}

export interface RelatedExpansion {
  terms: RelatedTerm[];
  senses: RelatedSenseInfo[];
  unmatched: string[];
  excluded: ExcludedRelation[];
}

export interface RelatedOptions {
  /** Frecuencia de tokens en el corpus. */
  corpusFreq?: Record<string, number>;
  /** Forma más frecuente en el corpus (para detectar nombres propios). */
  corpusDisplay?: Map<string, string> | ((token: string) => string | undefined);
  /** Riesgos de homografía por tildes (venia/venía). */
  homographRisks?: Record<string, HomographRisk> | Set<string>;
  /** Callbacks de morfología para el puente cuando no hay sinónimos MCR. */
  hasCorpusToken?: (token: string) => boolean | Promise<boolean>;
  hasLemma?: (token: string) => boolean | Promise<boolean>;
  getLemmaPos?: (token: string) => string | undefined | Promise<string | undefined>;
  /** Número máximo de sentidos alternativos que se conservan como información. */
  maxAlternatives?: number;
  maxSynsetTerms?: number;
  minSynonymFreq?: number;
  minSupport?: number;
  minSenseScore?: number;
}

function displayOf(options: RelatedOptions, token: string): string | undefined {
  if (!options.corpusDisplay) return undefined;
  if (typeof options.corpusDisplay === "function") return options.corpusDisplay(token);
  return options.corpusDisplay.get(token);
}

function isHomographRisk(options: RelatedOptions, token: string): boolean {
  if (!options.homographRisks) return false;
  if (options.homographRisks instanceof Set) return options.homographRisks.has(token);
  return Object.prototype.hasOwnProperty.call(options.homographRisks, token);
}

function polyPrefix(terms: string[]): number {
  return 1 + terms.length;
}

interface MorphLink {
  relation: "inflection" | "derivation";
  detail: string;
}

/** Parentesco morfológico directo entre dos formas (sin consultar MCR). */
function directMorphLink(a: string, b: string): MorphLink | null {
  if (a === b) return null;
  if (inflectionCandidates(a).some((c) => c.token === b)) {
    return { relation: "inflection", detail: `${b} es forma flexionada de ${a}` };
  }
  if (inflectionCandidates(b).some((c) => c.token === a)) {
    return { relation: "inflection", detail: `${a} es forma flexionada de ${b}` };
  }
  if (derivationCandidates(a).some((c) => c.token === b) || nominalDerivationCandidates(a).some((c) => c.token === b)) {
    return { relation: "derivation", detail: `${b} es derivado morfológico de ${a}` };
  }
  if (derivationCandidates(b).some((c) => c.token === a) || nominalDerivationCandidates(b).some((c) => c.token === a)) {
    return { relation: "derivation", detail: `${a} es derivado morfológico de ${b}` };
  }
  return null;
}

/** Parentesco morfológico mediado por un verbo (amor ↔ amado vía amar). */
async function morphLink(source: McrSource, a: string, b: string): Promise<MorphLink | null> {
  const direct = directMorphLink(a, b);
  if (direct) return direct;
  const hasLemma = async (lemma: string): Promise<boolean> => {
    const shard = await source.loadShard(mcrPrefix(lemma));
    return !!shard && Array.isArray(shard[lemma]) && shard[lemma].length > 0;
  };
  // b es forma de un verbo L y a deriva de L (p. ej. amado ← amar → amor).
  for (const lemma of verbLemmasForForm(b)) {
    if (!(await hasLemma(lemma))) continue;
    if (
      derivationCandidates(lemma).some((c) => c.token === a) ||
      nominalDerivationCandidates(lemma).some((c) => c.token === a)
    ) {
      return { relation: "derivation", detail: `${b} es forma de ${lemma}; ${a} deriva de ${lemma}` };
    }
  }
  for (const lemma of verbLemmasForForm(a)) {
    if (!(await hasLemma(lemma))) continue;
    if (
      derivationCandidates(lemma).some((c) => c.token === b) ||
      nominalDerivationCandidates(lemma).some((c) => c.token === b)
    ) {
      return { relation: "derivation", detail: `${a} es forma de ${lemma}; ${b} deriva de ${lemma}` };
    }
  }
  return null;
}

const PROPER_NOUN_RE = /^[A-ZÁÉÍÓÚÜÑ]/;

/**
 * Detecta consultas ambiguas que son a la vez lema MCR y forma verbal regular
 * de otro verbo (amo = dueño / yo amo; venia = perdón / venía; vino = bebida /
 * vino de venir). Si no hay derivación verificada entre ambos lemas, no se
 * expande el sentido para evitar asociaciones engañosas.
 */
async function verbFormAmbiguity(source: McrSource, term: string): Promise<string | null> {
  const list = await lookupMcrSenses(source, term);
  if (list.length === 0) return null;
  // Si el propio término es verbo, es una forma verbal esperada (p. ej. "canto" no).
  if (list.some((s) => s.id.endsWith("-v"))) return null;
  for (const lemma of verbLemmasForForm(term)) {
    if (lemma === term) continue;
    const shard = await source.loadShard(mcrPrefix(lemma));
    if (!shard || !Array.isArray(shard[lemma]) || shard[lemma].length === 0) continue;
    const stemLen = lemma.length - 2;
    const related = derivationCandidates(lemma).some((c) => {
      if (c.token !== term) return false;
      if (c.pattern === "o" && stemLen < 3) return false;
      return true;
    });
    if (!related) {
      return `término ambiguo: también es forma verbal de ${lemma} y no hay derivación verificada; no se expande`;
    }
  }
  return null;
}

interface SenseEvaluation {
  sense: McrSynset;
  accepted: { token: string; support: number; frequency: number }[];
  excluded: ExcludedRelation[];
  score: number;
  eligible: boolean;
  reason?: string;
}

async function polyCount(
  source: McrSource,
  token: string,
  options: RelatedOptions,
  cache: Map<string, number>
): Promise<number> {
  if (cache.has(token)) return cache.get(token)!;
  const shard = await source.loadShard(mcrPrefix(token));
  const rows = shard?.[token];
  const value = Array.isArray(rows) && rows.length > 0 ? rows.length : 1;
  cache.set(token, value);
  return value;
}

/**
 * Evalúa todos los sentidos de un lema y elige como máximo uno.
 * Exportada para la auditoría sistemática del recurso.
 */
export async function evaluateSenses(
  source: McrSource,
  term: string,
  options: RelatedOptions = {}
): Promise<{ list: McrSynset[]; evaluations: SenseEvaluation[]; chosen?: SenseEvaluation }> {
  const list = await lookupMcrSenses(source, term);
  const freq = options.corpusFreq;
  const maxTerms = options.maxSynsetTerms ?? MCR_MAX_SYNSET_TERMS;
  const minFreq = options.minSynonymFreq ?? MCR_MIN_SYNONYM_FREQ;
  const minSupport = options.minSupport ?? MCR_MIN_SYNONYM_SUPPORT;
  const minScore = options.minSenseScore ?? MCR_MIN_SENSE_SCORE;
  const polyCache = new Map<string, number>();
  const polyQ = Math.max(1, list.length);
  const termSetBySense = list.map((s) => new Set(s.terms));

  const evaluations: SenseEvaluation[] = [];
  for (const sense of list) {
    const excluded: ExcludedRelation[] = [];
    const accepted: { token: string; support: number; frequency: number }[] = [];
    if (sense.terms.length > maxTerms) {
      for (const candidate of sense.terms) {
        if (candidate === term) continue;
        excluded.push({
          term: candidate,
          synsetId: sense.id,
          reason: "synset demasiado grande (heterogéneo): no se usa como sinónimo",
          detail: `${sense.terms.length} términos (máximo ${maxTerms})`,
        });
      }
      evaluations.push({
        sense,
        accepted,
        excluded,
        score: 0,
        eligible: false,
        reason: `synset demasiado grande (${sense.terms.length} términos; máximo ${maxTerms}): se considera heterogéneo`,
      });
      continue;
    }
    for (const candidate of sense.terms) {
      if (candidate === term) continue;
      const base = { term: candidate, synsetId: sense.id };
      if (!/^[a-z]+$/.test(candidate)) {
        excluded.push({ ...base, reason: "término compuesto o con caracteres no léxicos; no se expanden frases" });
        continue;
      }
      if (candidate.length < 2 || STOPWORDS_ES.has(candidate)) {
        excluded.push({ ...base, reason: "palabra funcional o demasiado corta" });
        continue;
      }
      const display = displayOf(options, candidate);
      if (display && PROPER_NOUN_RE.test(display)) {
        excluded.push({ ...base, reason: "nombre propio; no se trata como sinónimo", detail: display });
        continue;
      }
      if (isHomographRisk(options, candidate)) {
        excluded.push({ ...base, reason: "homógrafo ambiguo por tildes en el corpus", detail: display });
        continue;
      }
      const morph = await morphLink(source, term, candidate);
      if (morph) {
        excluded.push({ ...base, reason: `relación morfológica (${morph.relation}), no sinonimia`, detail: morph.detail });
        continue;
      }
      // Apoyo de sinonimia: sentidos compartidos entre consulta y candidato.
      const shared = termSetBySense.reduce((n, terms) => (terms.has(candidate) ? n + 1 : n), 0);
      const polyT = await polyCount(source, candidate, options, polyCache);
      const support = Math.sqrt((shared / Math.max(1, polyQ)) * (shared / Math.max(1, polyT)));
      if (support < minSupport) {
        excluded.push({
          ...base,
          reason: "apoyo de sinonimia insuficiente: asociación débil o sentido poco compartido",
          detail: `apoyo ${support.toFixed(2)} < ${minSupport}`,
        });
        continue;
      }
      const candidateFreq = freq ? freq[candidate] || 0 : undefined;
      if (candidateFreq !== undefined && candidateFreq < minFreq) {
        excluded.push({
          ...base,
          reason: "sinónimo con presencia insuficiente en el corpus",
          detail: `frecuencia ${candidateFreq} < ${minFreq}`,
        });
        continue;
      }
      accepted.push({ token: candidate, support, frequency: candidateFreq ?? 0 });
    }
    if (accepted.length === 0) {
      const primary = excluded.length > 0 ? excluded[0] : undefined;
      evaluations.push({
        sense,
        accepted,
        excluded,
        score: 0,
        eligible: false,
        reason: primary ? `sin sinónimos válidos (${excluded.length} término(s) descartado(s))` : "sentido sin sinónimos",
      });
      continue;
    }
    accepted.sort((a, b) => b.support - a.support || b.frequency - a.frequency || a.token.localeCompare(b.token));
    const meanSupport = accepted.reduce((n, a) => n + a.support, 0) / accepted.length;
    const freqSum = accepted.reduce((n, a) => n + a.frequency, 0);
    const score = meanSupport * Math.log(1 + freqSum);
    evaluations.push({
      sense,
      accepted,
      excluded,
      score,
      eligible: score >= minScore,
      reason: score >= minScore ? undefined : `puntuación de sentido insuficiente (${score.toFixed(2)} < ${minScore})`,
    });
  }

  // Orden: elegibles primero, mayor puntuación, luego apoyo y por último id.
  const eligible = evaluations.filter((e) => e.eligible).sort((a, b) => b.score - a.score || a.sense.id.localeCompare(b.sense.id));
  const notEligible = evaluations.filter((e) => !e.eligible).sort((a, b) => a.sense.id.localeCompare(b.sense.id));
  const ordered = [...eligible, ...notEligible];
  const chosen = eligible[0];
  if (chosen) chosen.reason = undefined;
  // Marcar los demás sentidos elegibles como no aplicados por menor puntuación.
  for (const e of eligible.slice(1)) {
    e.eligible = false;
    e.reason = `sentido alternativo con menor puntuación (${e.score.toFixed(2)} < ${chosen.score.toFixed(2)})`;
  }
  return { list, evaluations: ordered, chosen };
}

/**
 * Expande una consulta con sinónimos de MCR (un sentido por lema, sin recursión).
 * Incluye siempre los tokens originales con kind "original".
 */
export async function expandRelated(
  source: McrSource,
  rawOrTokens: string | string[],
  options: RelatedOptions = {}
): Promise<RelatedExpansion> {
  const rawTokens = Array.isArray(rawOrTokens)
    ? rawOrTokens
    : tokenizeNormalized(normalizeQuery(rawOrTokens));
  // Para frases se expanden los términos con valor de búsqueda; si no hay, todos.
  const expandable =
    rawTokens.length > 1 ? fragmentTokens(rawTokens) : rawTokens.filter((t) => t.trim().length > 0);
  const tokens = [...new Set(rawTokens)];
  const terms: RelatedTerm[] = tokens.map((token) => ({ token, kind: "original" }));
  const seen = new Set(tokens);
  const senses: RelatedSenseInfo[] = [];
  const excluded: ExcludedRelation[] = [];
  const unmatched: string[] = [];
  const maxAlternatives = options.maxAlternatives ?? 3;
  const maxSynonyms = options.maxSynsetTerms ?? MCR_MAX_SYNSET_TERMS;

  const bridgeOptions: BroadExpansionOptions | null =
    options.hasCorpusToken && options.hasLemma
      ? {
          hasCorpusToken: options.hasCorpusToken,
          hasLemma: options.hasLemma,
          getLemmaPos: options.getLemmaPos,
          isHomographRisk: (token) => isHomographRisk(options, token),
        }
      : null;

  /**
   * Puente morfológico: si la forma consultada no tiene sinónimos MCR, se
   * buscan formas base/derivadas verificadas (oraba → orar → oracion) y sus
   * sinónimos MCR. Las formas puente se añaden como familia.
   */
  const addBridge = async (term: string): Promise<void> => {
    if (!bridgeOptions) return;
    const candidates = await relatedBridgeCandidates(term, bridgeOptions);
    const limit = Math.min(MCR_MAX_SYNONYMS_PER_SENSE, Math.max(0, maxSynonyms - 1));
    for (const cand of candidates) {
      if (cand.token === term) continue;
      if (!seen.has(cand.token)) {
        seen.add(cand.token);
        terms.push({
          token: cand.token,
          kind: "family",
          sourceToken: term,
          relation: cand.relation,
          rule: cand.rule,
          provenance: cand.provenance,
          confidence: "media",
        });
      }
      const candSenses = await lookupMcrSenses(source, cand.token);
      if (candSenses.length === 0) continue;
      const { evaluations, chosen } = await evaluateSenses(source, cand.token, options);
      if (!chosen) continue;
      const alternativeEvaluations = evaluations.filter((e) => e !== chosen);
      senses.push({
        term: cand.token,
        synsetId: chosen.sense.id,
        terms: chosen.sense.terms.slice(),
        alternatives: alternativeEvaluations.map((e) => e.sense.id).slice(0, maxAlternatives),
        used: true,
        synonyms: chosen.accepted.slice(),
        excluded: chosen.excluded,
        score: chosen.score,
      });
      for (const alt of alternativeEvaluations) {
        senses.push({
          term: cand.token,
          synsetId: alt.sense.id,
          terms: alt.sense.terms.slice(),
          alternatives: [],
          used: false,
          synonyms: [],
          excluded: alt.excluded,
          score: alt.score,
          reason: alt.reason || "sin sinónimos válidos",
        });
        excluded.push(...alt.excluded);
      }
      excluded.push(...chosen.excluded);
      for (const syn of chosen.accepted.slice(0, limit)) {
        if (seen.has(syn.token)) continue;
        seen.add(syn.token);
        terms.push({
          token: syn.token,
          kind: "synonym",
          sourceToken: term,
          synsetId: chosen.sense.id,
          support: syn.support,
          confidence: syn.support >= 0.5 ? "alta" : "media",
        });
      }
    }
  };

  for (const term of expandable) {
    const list = await lookupMcrSenses(source, term);
    if (list.length === 0) {
      unmatched.push(term);
      await addBridge(term);
      continue;
    }
    const ambiguity = await verbFormAmbiguity(source, term);
    if (ambiguity) {
      for (const s of list) {
        senses.push({
          term,
          synsetId: s.id,
          terms: s.terms.slice(),
          alternatives: [],
          used: false,
          synonyms: [],
          excluded: [],
          score: 0,
          reason: ambiguity,
        });
      }
      continue;
    }
    const { evaluations, chosen } = await evaluateSenses(source, term, options);
    if (!chosen) {
      // Sin expansión segura: se informan TODOS los sentidos evaluados y sus motivos.
      const reasons = evaluations.map((e) => `${e.sense.id}: ${e.reason || "sin sinónimos válidos"}`);
      for (const e of evaluations) {
        senses.push({
          term,
          synsetId: e.sense.id,
          terms: e.sense.terms.slice(),
          alternatives: [],
          used: false,
          synonyms: [],
          excluded: e.excluded,
          score: e.score,
          reason: e.reason || "sin sinónimos válidos",
        });
        excluded.push(...e.excluded);
      }
      senses.push({
        term,
        synsetId: "",
        terms: [],
        alternatives: [],
        used: false,
        synonyms: [],
        excluded: [],
        score: 0,
        reason: `sin expansión: ningún sentido superó los criterios (${reasons.join("; ")})`,
      });
      await addBridge(term);
      continue;
    }

    const alternativeEvaluations = evaluations.filter((e) => e !== chosen);
    const alternatives = alternativeEvaluations.map((e) => e.sense.id).slice(0, maxAlternatives);
    senses.push({
      term,
      synsetId: chosen.sense.id,
      terms: chosen.sense.terms.slice(),
      alternatives,
      used: true,
      synonyms: chosen.accepted.slice(),
      excluded: chosen.excluded,
      score: chosen.score,
    });
    for (const alt of alternativeEvaluations) {
      senses.push({
        term,
        synsetId: alt.sense.id,
        terms: alt.sense.terms.slice(),
        alternatives: [],
        used: false,
        synonyms: [],
        excluded: alt.excluded,
        score: alt.score,
        reason: alt.reason || "sin sinónimos válidos",
      });
      excluded.push(...alt.excluded);
    }
    excluded.push(...chosen.excluded);

    const limit = Math.min(MCR_MAX_SYNONYMS_PER_SENSE, Math.max(0, maxSynonyms - 1));
    for (const syn of chosen.accepted.slice(0, limit)) {
      if (seen.has(syn.token)) continue;
      seen.add(syn.token);
      terms.push({
        token: syn.token,
        kind: "synonym",
        sourceToken: term,
        synsetId: chosen.sense.id,
        support: syn.support,
        confidence: syn.support >= 0.5 ? "alta" : "media",
      });
    }
  }

  return { terms, senses, unmatched, excluded };
}

/** Expansión relacionada sobre shards ya cargados (útil en pruebas). */
export function expandRelatedFromShards(
  shards: Record<string, McrShard>,
  rawOrTokens: string | string[],
  options: RelatedOptions = {}
): Promise<RelatedExpansion> {
  const source: McrSource = {
    loadShard: async (prefix) => shards[prefix] ?? null,
  };
  return expandRelated(source, rawOrTokens, options);
}

export { polyPrefix as _polyPrefixForTests };
