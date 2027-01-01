/**
 * Construcción del plan de búsqueda: análisis de frase, expansión lingüística
 * (MCR 3.0 / familias) y metadatos de filtros. Es la pieza que separa la
 * interpretación de la consulta de la recuperación de versículos.
 */
import { normalizeQuery, tokenizeNormalized } from "./text.ts";
import { analyzePhrase, planFragments, type PhraseMode } from "./phrase.ts";
import {
  expandRelated,
  mcrPrefix,
  type HomographRisk,
  type McrQualityData,
  type McrShard,
  type McrSource,
} from "./mcr.ts";
import { expandBroad } from "./morphology.ts";
import { loadLexicon, type LexiconData } from "./lexicon.ts";
import type {
  ExpandedTerm,
  FamilyDiagnostic,
  FamilyDiscardDiagnostic,
  SearchDiagnostics,
  SearchFilters,
  SearchMode,
  SearchPlan,
  SenseDiagnostic,
  SenseNote,
  SynonymDiagnostic,
} from "./types.ts";

const BASE = () =>
  new URL(`${import.meta.env.BASE_URL || "/"}data/linguistic/mcr-es/`, self.location.origin).href.replace(/\/$/, "");

const mcrMemory = new Map<string, McrShard | null>();

/** Carga perezosa y cacheada de un shard de MCR 3.0 (español). */
export async function loadMcrShard(prefix: string): Promise<McrShard | null> {
  if (mcrMemory.has(prefix)) return mcrMemory.get(prefix) ?? null;
  try {
    const res = await fetch(`${BASE()}/shards/${encodeURIComponent(prefix)}.json`);
    if (res.status === 404) {
      mcrMemory.set(prefix, null);
      return null;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    let data: McrShard;
    try {
      data = JSON.parse(text) as McrShard;
    } catch {
      mcrMemory.set(prefix, null);
      return null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      mcrMemory.set(prefix, null);
      return null;
    }
    mcrMemory.set(prefix, data);
    return data;
  } catch {
    return null;
  }
}

export const mcrClientSource: McrSource = { loadShard: loadMcrShard };

export function clearMcrCache(): void {
  mcrMemory.clear();
  qualityPromise = null;
}

/** Comprueba si un lema normalizado existe en MCR (para validar derivaciones). */
export async function hasMcrLemma(token: string): Promise<boolean> {
  const shard = await loadMcrShard(mcrPrefix(token));
  if (!shard) return false;
  return Object.prototype.hasOwnProperty.call(shard, token);
}

interface QualityFile {
  homographRisks?: Record<string, HomographRisk>;
  /** [nº de sentidos, categorías, forma original] */
  lemmas?: Record<string, [number, string, string]>;
}

let qualityPromise: Promise<McrQualityData | null> | null = null;

/** Calidad léxica (polysemia, categorías, formas originales y homógrafos). */
export function loadMcrQuality(): Promise<McrQualityData | null> {
  if (qualityPromise) return qualityPromise;
  qualityPromise = fetch(`${BASE()}/quality.json`)
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as QualityFile;
      const lemmas: NonNullable<McrQualityData["lemmas"]> = {};
      for (const [lemma, row] of Object.entries(data.lemmas || {})) {
        if (!Array.isArray(row)) continue;
        lemmas[lemma] = { poly: Number(row[0]) || 1, pos: String(row[1] || ""), display: String(row[2] || lemma) };
      }
      return { homographRisks: data.homographRisks || {}, lemmas } as McrQualityData;
    })
    .catch(() => {
      qualityPromise = null;
      return null;
    });
  return qualityPromise;
}

export interface BuildPlanInput {
  query: string;
  mode: SearchMode;
  phraseMode?: PhraseMode | null;
  filters: SearchFilters;
  books: { file: string; bookName: string }[];
  versions: { id: string; shortName: string }[];
  maxResults?: number;
  /** Inyección opcional para pruebas (sin fetch). */
  lexiconData?: LexiconData | null;
  mcrSource?: McrSource;
  qualityData?: McrQualityData | null;
}

/** Construye el plan completo de búsqueda (sin tocar el corpus de versículos). */
export async function buildSearchPlan(input: BuildPlanInput): Promise<SearchPlan> {
  const normalized = normalizeQuery(input.query);
  const tokens = tokenizeNormalized(normalized);
  const phrase = analyzePhrase(input.query);
  const isPhrase = phrase.isPhrase;
  const effectivePhraseMode: PhraseMode | null = isPhrase ? input.phraseMode ?? phrase.recommended : null;
  const fragments = planFragments(tokens);
  const contentTokens = fragments.fragments;
  const literalTokens = effectivePhraseMode === "literal" ? tokens : null;

  const bookNames: Record<string, string> = {};
  for (const b of input.books) bookNames[b.file] = b.bookName;
  const versionLabels: Record<string, string> = {};
  for (const v of input.versions) versionLabels[v.id] = v.shortName;

  let lexicon: LexiconData | null = null;
  if (input.lexiconData !== undefined) {
    lexicon = input.lexiconData;
  } else {
    try {
      lexicon = await loadLexicon();
    } catch {
      lexicon = null;
    }
  }
  const mcrSource = input.mcrSource ?? mcrClientSource;
  let quality: McrQualityData | null | undefined = input.qualityData;
  if (quality === undefined) {
    try {
      quality = await loadMcrQuality();
    } catch {
      quality = null;
    }
  }

  let terms: ExpandedTerm[] = [];
  const notes: string[] = [];
  let senses: SenseNote[] | undefined;
  let unmatchedTerms: string[] | undefined;
  let diagnostics: SearchDiagnostics | undefined;
  const changedTerms: NonNullable<SearchPlan["changedTerms"]> = [];

  const lemmaInfo = async (token: string): Promise<{ exists: boolean; pos?: string }> => {
    const q = quality?.lemmas?.[token];
    if (q) return { exists: true, pos: typeof q === "object" && !Array.isArray(q) ? q.pos : undefined };
    const shard = await mcrSource.loadShard(mcrPrefix(token));
    if (!shard || !Object.prototype.hasOwnProperty.call(shard, token)) return { exists: false };
    const rows = shard[token];
    const pos = [...new Set(rows.map((r) => r[0].slice(-1)))].join("");
    return { exists: true, pos };
  };
  const hasLemma = async (token: string): Promise<boolean> => (await lemmaInfo(token)).exists;
  const getLemmaPos = async (token: string): Promise<string | undefined> => {
    const info = await lemmaInfo(token);
    return info.exists ? info.pos : undefined;
  };

  if (input.mode === "exact") {
    if (isPhrase && effectivePhraseMode === "fragmented") {
      terms = contentTokens.map((token) => ({ token, kind: "original" as const }));
    } else {
      terms = tokens.map((token) => ({ token, kind: "original" as const }));
    }
  } else if (input.mode === "related") {
    const expansion = await expandRelated(mcrSource, tokens, {
      corpusFreq: lexicon?.freq,
      corpusDisplay: lexicon?.display,
      homographRisks: quality?.homographRisks,
      hasCorpusToken: (token) => !!lexicon?.freq[token],
      hasLemma,
      getLemmaPos,
    });
    // En frases fragmentadas solo se conservan originales con valor de búsqueda.
    const keepOriginal = (token: string) =>
      !isPhrase || effectivePhraseMode === "literal" || contentTokens.includes(token);
    terms = expansion.terms
      .filter((t) => t.kind !== "original" || keepOriginal(t.token))
      .map((t) => ({
        token: t.token,
        kind: t.kind,
        sourceToken: t.sourceToken,
        synsetId: t.synsetId,
        relation: t.relation,
        rule: t.rule,
        provenance: t.provenance,
        support: t.support,
        confidence: t.confidence,
      }));
    if (terms.length === 0) terms = tokens.map((token) => ({ token, kind: "original" as const }));
    for (const t of terms) {
      if (t.kind === "synonym") {
        changedTerms.push({
          token: t.token,
          sourceToken: t.sourceToken || t.token,
          kind: "synonym",
          synsetId: t.synsetId,
          support: t.support,
          confidence: t.confidence,
        });
      } else if (t.kind === "family") {
        changedTerms.push({
          token: t.token,
          sourceToken: t.sourceToken || t.token,
          kind: "family",
          relation: t.relation,
          confidence: t.confidence,
          provenance: t.provenance,
        });
      }
    }

    const usedSenses = expansion.senses.filter((s) => s.used);
    const discardedSenses = expansion.senses.filter((s) => !s.used && s.synsetId);
    const synonymDiags: SynonymDiagnostic[] = terms
      .filter((t) => t.kind === "synonym")
      .map((t) => ({
        token: t.token,
        sourceToken: t.sourceToken || t.token,
        synsetId: t.synsetId || "",
        support: t.support,
        confidence: t.confidence,
      }));
    const senseDiags: SenseDiagnostic[] = [
      ...usedSenses.map((s) => ({
        term: s.term,
        synsetId: s.synsetId,
        terms: s.terms,
        used: true,
        score: s.score,
        synonyms: (s.synonyms || []).map((x) => ({ token: x.token, support: x.support, frequency: x.frequency })),
        excluded: (s.excluded || []).map((x) => ({ term: x.term, synsetId: x.synsetId, reason: x.reason, detail: x.detail })),
      })),
      ...discardedSenses.map((s) => ({
        term: s.term,
        synsetId: s.synsetId,
        terms: s.terms,
        used: false,
        reason: s.reason || "sin sinónimos válidos",
        score: s.score,
        synonyms: [],
        excluded: (s.excluded || []).map((x) => ({ term: x.term, synsetId: x.synsetId, reason: x.reason, detail: x.detail })),
      })),
    ];
    // Un término puede estar excluido en un sentido descartado y usado en el sentido
    // elegido (p. ej. cariño). En "relaciones excluidas" solo se listan los NO usados;
    // el detalle por sentido sigue en las tarjetas de sentidos descartados.
    const appliedSynonymTokens = new Set(terms.filter((t) => t.kind === "synonym").map((t) => t.token));
    const excludedDiags = expansion.excluded
      .filter((x) => !appliedSynonymTokens.has(x.term))
      .map((x) => ({
        term: x.term,
        synsetId: x.synsetId,
        reason: x.reason,
        detail: x.detail,
      }));
    diagnostics = {
      mcr: {
        senses: senseDiags,
        synonyms: synonymDiags,
        excluded: excludedDiags,
        unmatched: expansion.unmatched,
        limited: usedSenses.length === 0,
      },
    };

    if (usedSenses.length > 0) {
      senses = usedSenses.map((s) => ({
        term: s.term,
        synsetId: s.synsetId,
        terms: s.terms,
        alternativeIds: s.alternatives,
      }));
      const parts = usedSenses.map(
        (s) =>
          `${s.term}: ${(s.synonyms || []).map((x) => x.token).slice(0, 6).join(", ") || "sin sinónimos"} (${s.synsetId})`
      );
      notes.push(`MCR 3.0 · sentido usado — ${parts.join("; ")}`);
      if (discardedSenses.length > 0) {
        notes.push(
          `MCR 3.0 · sentidos alternativos no aplicados: ${discardedSenses
            .slice(0, 6)
            .map((s) => `${s.term} (${s.synsetId})`)
            .join("; ")}`
        );
      }
    } else {
      notes.push(
        "MCR 3.0 · sin expansión: ningún sentido superó los criterios de sinonimia verificada. Se busca solo la forma original."
      );
      if (discardedSenses.length > 0) {
        notes.push(
          `MCR 3.0 · sentidos evaluados y descartados: ${discardedSenses
            .slice(0, 6)
            .map((s) => `${s.term} (${s.synsetId}: ${s.reason || "sin sinónimos válidos"})`)
            .join("; ")}`
        );
      }
    }
    if (expansion.unmatched.length > 0) {
      unmatchedTerms = expansion.unmatched;
      notes.push(`Sin entrada en MCR 3.0: ${expansion.unmatched.join(", ")}. Se buscó solo la forma original.`);
    }
  } else {
    // Búsqueda amplia: familias léxicas verificadas.
    const baseTokens = isPhrase && effectivePhraseMode === "fragmented" ? contentTokens : isPhrase && effectivePhraseMode === "literal" ? contentTokens : tokens;
    const expansion = await expandBroad(baseTokens, {
      hasCorpusToken: (token) => !!lexicon?.freq[token],
      hasLemma,
      getLemmaPos,
      isHomographRisk: (token) => !!quality?.homographRisks?.[token],
    });
    terms = expansion.terms.map((t) => ({
      token: t.token,
      kind: t.kind,
      sourceToken: t.sourceToken,
      relation: t.relation,
      rule: t.rule,
      provenance: t.provenance,
      confidence: t.confidence,
    }));
    const inflections: FamilyDiagnostic[] = [];
    const derivations: FamilyDiagnostic[] = [];
    for (const v of expansion.variants) {
      const diag: FamilyDiagnostic = {
        token: v.token,
        sourceToken: v.sourceToken,
        relation: v.relation || "inflection",
        rule: v.rule,
        provenance: v.provenance,
        confidence: v.confidence,
      };
      if (v.relation === "derivation") derivations.push(diag);
      else inflections.push(diag);
      changedTerms.push({
        token: v.token,
        sourceToken: v.sourceToken,
        kind: "family",
        relation: v.relation,
        support: undefined,
        confidence: v.confidence,
        provenance: v.provenance,
      });
    }
    const discarded: FamilyDiscardDiagnostic[] = expansion.discarded.map((d) => ({
      token: d.token,
      sourceToken: d.sourceToken,
      relation: d.relation,
      rule: d.rule,
      reason: d.reason,
      detail: d.detail,
    }));
    diagnostics = { family: { inflections, derivations, discarded } };
    if (expansion.variants.length > 0) {
      notes.push(
        `Familia léxica: ${expansion.variants
          .slice(0, 16)
          .map((v) => `${v.token} (${v.relation === "inflection" ? "flexión" : "derivación"})`)
          .join(", ")}${expansion.variants.length > 16 ? `… +${expansion.variants.length - 16}` : ""}`
      );
    } else {
      notes.push("Sin variantes de familia verificadas para esta consulta.");
    }
    if (isPhrase && effectivePhraseMode === "literal") {
      notes.push("En modo amplio la frase literal mantiene la secuencia original; las variantes se resaltan como familia.");
    }
  }

  // Formas visibles del corpus para los tokens que el diagnóstico y las
  // etiquetas muestran (evita «carino» en lugar de «cariño»).
  const displays: Record<string, string> = {};
  const displayMap = lexicon?.display;
  const add = (token: string | undefined) => {
    if (!token || displays[token]) return;
    let d = displayMap?.get(token);
    if (!d) {
      // Forma original de MCR (p. ej. «amorío»), ausente del corpus.
      const q = quality?.lemmas?.[token];
      const qd = Array.isArray(q) ? q[2] : q?.display;
      if (qd && normalizeQuery(qd) === token) d = qd;
    }
    if (d && d !== token) displays[token] = d;
  };
  for (const t of terms) add(t.token);
  for (const s of senses || []) add(s.term);
  for (const s of diagnostics?.mcr?.senses || []) {
    add(s.term);
    for (const t of s.terms) add(t);
    for (const y of s.synonyms) add(y.token);
    for (const x of s.excluded) add(x.term);
  }
  for (const s of diagnostics?.mcr?.synonyms || []) add(s.token);
  for (const x of diagnostics?.mcr?.excluded || []) add(x.term);
  for (const u of diagnostics?.mcr?.unmatched || []) add(u);
  if (diagnostics?.family) {
    for (const v of [...diagnostics.family.inflections, ...diagnostics.family.derivations, ...diagnostics.family.discarded]) {
      add(v.token);
    }
  }
  for (const c of changedTerms) add(c.token);
  for (const u of unmatchedTerms || []) add(u);

  const plan: SearchPlan = {
    query: input.query,
    normalized,
    tokens,
    contentTokens,
    mode: input.mode,
    isPhrase,
    phraseMode: effectivePhraseMode,
    filters: { ...input.filters },
    terms,
    minMatches: fragments.minMatches,
    literalTokens,
    bookNames,
    versionLabels,
    notes,
    senses,
    unmatchedTerms,
    changedTerms: changedTerms.length > 0 ? changedTerms : undefined,
    diagnostics,
    displays: Object.keys(displays).length > 0 ? displays : undefined,
    maxResults: input.maxResults ?? 600,
  };
  return plan;
}
