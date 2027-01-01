/** Modelo compartido del nuevo buscador bíblico. */

export type SearchMode = "exact" | "related" | "broad";
export type PhraseMode = "literal" | "fragmented";
export type TestamentFilter = "all" | "ot" | "nt";
export type MatchKind = "original" | "synonym" | "family";

export type MatchType =
  | "literal"
  | "exact"
  | "all-terms"
  | "family"
  | "synonym"
  | "fragmented";

export interface SearchFilters {
  /** Una versión concreta o ["all"] (la UI envía la lista expandida). */
  versionIds: string[];
  testament: TestamentFilter;
  bookFile: string | null;
  chapter: number | null;
}

export interface ExpandedTerm {
  token: string;
  kind: MatchKind;
  sourceToken?: string;
  synsetId?: string;
  relation?: "inflection" | "derivation";
  rule?: string;
  provenance?: string;
  confidence?: "alta" | "media";
  /** Apoyo de sinonimia MCR (0..1) cuando kind = synonym. */
  support?: number;
}

export interface SenseNote {
  term: string;
  synsetId: string;
  terms: string[];
  alternativeIds: string[];
}

export interface ExcludedRelationNote {
  term: string;
  synsetId?: string;
  reason: string;
  detail?: string;
}

export interface SenseDiagnostic {
  term: string;
  synsetId: string;
  terms: string[];
  used: boolean;
  reason?: string;
  score?: number;
  synonyms: { token: string; support?: number; frequency?: number }[];
  excluded: ExcludedRelationNote[];
}

export interface SynonymDiagnostic {
  token: string;
  sourceToken: string;
  synsetId: string;
  support?: number;
  confidence?: "alta" | "media";
}

export interface FamilyDiagnostic {
  token: string;
  sourceToken: string;
  relation: "inflection" | "derivation";
  rule?: string;
  provenance?: string;
  confidence?: "alta" | "media";
}

export interface FamilyDiscardDiagnostic {
  token: string;
  sourceToken: string;
  relation?: "inflection" | "derivation";
  rule?: string;
  reason: string;
  detail?: string;
}

/** Diagnóstico estructurado: refleja exactamente la expansión ejecutada. */
export interface SearchDiagnostics {
  mcr?: {
    senses: SenseDiagnostic[];
    synonyms: SynonymDiagnostic[];
    excluded: ExcludedRelationNote[];
    unmatched: string[];
    /** true si no se aplicó ningún sentido por falta de certeza. */
    limited?: boolean;
  };
  family?: {
    inflections: FamilyDiagnostic[];
    derivations: FamilyDiagnostic[];
    discarded: FamilyDiscardDiagnostic[];
  };
}

export interface SearchPlan {
  query: string;
  normalized: string;
  tokens: string[];
  contentTokens: string[];
  mode: SearchMode;
  isPhrase: boolean;
  phraseMode: PhraseMode | null;
  filters: SearchFilters;
  terms: ExpandedTerm[];
  /** Mínimo de fragmentos distintos para búsqueda fragmentada. */
  minMatches: number;
  /** Secuencia completa de tokens para búsqueda literal. */
  literalTokens: string[] | null;
  /** Nombres de libro por archivo (catálogo bíblico real de BSS). */
  bookNames: Record<string, string>;
  /** Etiqueta legible de cada versión (RV1909, etc.). */
  versionLabels: Record<string, string>;
  /** Información transparente de la expansión aplicada. */
  notes: string[];
  senses?: SenseNote[];
  unmatchedTerms?: string[];
  changedTerms?: {
    token: string;
    sourceToken: string;
    kind: "synonym" | "family";
    relation?: string;
    synsetId?: string;
    support?: number;
    confidence?: "alta" | "media";
    provenance?: string;
  }[];
  diagnostics?: SearchDiagnostics;
  /** Forma visible (con tildes/ñ) de los tokens normalizados, si existe en el corpus. */
  displays?: Record<string, string>;
  maxResults?: number;
}

export interface MatchedTerm {
  token: string;
  kind: MatchKind;
  sourceToken?: string;
  synsetId?: string;
  relation?: "inflection" | "derivation";
  rule?: string;
}

export interface VerseRow {
  id: number;
  ref: string;
  chapter: number;
  number: number;
  text: string;
}

export interface SearchResult {
  /** Identidad: versión | libro | capítulo | versículo. */
  key: string;
  versionId: string;
  versionLabel: string;
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  number: number;
  ref: string;
  text: string;
  score: number;
  matchType: MatchType;
  matchedTerms: MatchedTerm[];
}

export interface SearchResponse {
  results: SearchResult[];
  total: number;
  truncated: boolean;
}

export interface SearchHistoryEntry {
  id: string;
  query: string;
  mode: SearchMode;
  phraseMode: PhraseMode | null;
  versionId: string;
  testament: TestamentFilter;
  bookFile: string | null;
  chapter: number | null;
  createdAt: number;
}
