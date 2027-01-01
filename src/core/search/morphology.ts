/**
 * Búsqueda amplia: variantes flexivas y derivadas verificables del español.
 *
 * - Flexión: tablas regulares explícitas de conjugación (-ar, -er, -ir) y
 *   plural de sustantivos y adjetivos. Las tablas verbales solo se aplican si
 *   la palabra es verbo según MCR (o si no hay información de categoría).
 * - Derivación: patrones explícitos y cerrados (sufijos verbales, -oso/-osa,
 *   -mente, en-...-ar/ado). No se eliminan sufijos de forma indiscriminada.
 * - Validación: cada candidato se acepta solo si existe en el corpus (forma
 *   flexionada) o en el corpus Y es lema MCR (derivación). Los candidatos no
 *   verificados se descartan y se registran con su motivo.
 * - Homógrafos: si la forma más frecuente en el corpus tiene una sílaba tónica
 *   distinta a la del lema MCR (p. ej. venia/venía), el candidato se descarta.
 * - Cada variante conserva lema de origen, forma, tipo, procedencia y
 *   confianza.
 *
 * Limitación conocida: no es un analizador morfológico completo; las formas
 * irregulares solo aparecen si están presentes en el corpus/MCR. Nunca se
 * amplía recursivamente (la derivación verbal genera como máximo un paso).
 */

export type FamilyRelation = "inflection" | "derivation";
export type FamilyConfidence = "alta" | "media";

export interface FamilyCandidate {
  token: string;
  relation: FamilyRelation;
  rule: string;
  /** Sufijo o patrón que originó el candidato. */
  pattern?: string;
  confidence?: FamilyConfidence;
}

export interface BroadExpansionOptions {
  /** Comprueba si un token normalizado existe en el corpus (flexión). */
  hasCorpusToken: (token: string) => boolean | Promise<boolean>;
  /** Comprueba si un token normalizado es lema en MCR (derivación). */
  hasLemma: (token: string) => boolean | Promise<boolean>;
  /** Categorías gramaticales MCR del lema (p. ej. "n", "v", "a", "r"). */
  getLemmaPos?: (token: string) => string | undefined | Promise<string | undefined>;
  /** Marca lemas con riesgo de homografía por tildes (venia/venía). */
  isHomographRisk?: (token: string) => boolean;
  /** Frecuencia del corpus (si se conoce); se exige presencia si no hay callback de frecuencia. */
  getCorpusFreq?: (token: string) => number | undefined;
}

export interface BroadTerm {
  token: string;
  kind: "original" | "family";
  sourceToken: string;
  relation?: FamilyRelation;
  rule?: string;
  provenance?: string;
  confidence?: FamilyConfidence;
}

export interface BroadDiscard {
  token: string;
  sourceToken: string;
  relation?: FamilyRelation;
  rule?: string;
  reason: string;
  detail?: string;
}

export interface BroadExpansion {
  terms: BroadTerm[];
  variants: BroadTerm[];
  discarded: BroadDiscard[];
}

const AR_PRESENT = ["o", "as", "a", "amos", "ais", "an"];
const AR_PRETERITE = ["e", "aste", "o", "amos", "asteis", "aron"];
const AR_IMPERFECT = ["aba", "abas", "abamos", "abais", "aban"];
const AR_FUTURE = ["are", "aras", "ara", "aremos", "areis", "aran"];
const AR_CONDITIONAL = ["aria", "arias", "ariamos", "ariais", "arian"];
const AR_SUBJ_PRESENT = ["e", "es", "e", "emos", "eis", "en"];
const AR_SUBJ_IMPERFECT_A = ["ara", "aras", "aramos", "arais", "aran"];
const AR_SUBJ_IMPERFECT_SE = ["ase", "ases", "asemos", "aseis", "asen"];
const AR_IMPERATIVE = ["a", "ad"];
const AR_NONFINITE = ["ando", "ado", "ada", "ados", "adas"];

const ER_IR_PRESENT = ["o", "es", "e", "emos", "eis", "en"];
const ER_IR_PRETERITE = ["i", "iste", "io", "imos", "isteis", "ieron"];
const ER_IR_IMPERFECT = ["ia", "ias", "iamos", "iais", "ian"];
const ER_IR_SUBJ_PRESENT = ["a", "as", "a", "amos", "ais", "an"];
const ER_IR_SUBJ_IMPERFECT_A = ["iera", "ieras", "ieramos", "ierais", "ieran"];
const ER_IR_SUBJ_IMPERFECT_SE = ["iese", "ieses", "iesemos", "ieseis", "iesen"];
const ER_FUTURE = ["ere", "eras", "era", "eremos", "ereis", "eran"];
const ER_CONDITIONAL = ["eria", "erias", "eriamos", "eriais", "erian"];
const IR_FUTURE = ["ire", "iras", "ira", "iremos", "ireis", "iran"];
const IR_CONDITIONAL = ["iria", "irias", "iriamos", "iriais", "irian"];
const ER_IMPERATIVE = ["e", "ed"];
const IR_IMPERATIVE = ["e", "id"];
const ER_NONFINITE = ["iendo", "ido", "ida", "idos", "idas"];
const IR_NONFINITE = ["iendo", "ido", "ida", "idos", "idas"];

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

const AR_ENDINGS = unique([
  ...AR_PRESENT, ...AR_PRETERITE, ...AR_IMPERFECT, ...AR_FUTURE, ...AR_CONDITIONAL,
  ...AR_SUBJ_PRESENT, ...AR_SUBJ_IMPERFECT_A, ...AR_SUBJ_IMPERFECT_SE, ...AR_IMPERATIVE, ...AR_NONFINITE,
]);
const ER_ENDINGS = unique([
  ...ER_IR_PRESENT, ...ER_IR_PRETERITE, ...ER_IR_IMPERFECT, ...ER_IR_SUBJ_PRESENT,
  ...ER_IR_SUBJ_IMPERFECT_A, ...ER_IR_SUBJ_IMPERFECT_SE, ...ER_FUTURE, ...ER_CONDITIONAL,
  ...ER_IMPERATIVE, ...ER_NONFINITE,
]);
const IR_ENDINGS = unique([
  ...ER_IR_PRESENT, ...ER_IR_PRETERITE, ...ER_IR_IMPERFECT, ...ER_IR_SUBJ_PRESENT,
  ...ER_IR_SUBJ_IMPERFECT_A, ...ER_IR_SUBJ_IMPERFECT_SE, ...IR_FUTURE, ...IR_CONDITIONAL,
  ...IR_IMPERATIVE, ...IR_NONFINITE,
]);

const VERB_ENDINGS: Record<"ar" | "er" | "ir", string[]> = {
  ar: AR_ENDINGS,
  er: ER_ENDINGS,
  ir: IR_ENDINGS,
};

const DERIVATION_SUFFIXES: Record<"ar" | "er" | "ir", string[]> = {
  // amar → amante, amable, amador, amación; temer → temor; vivir → vividor
  ar: ["ante", "antes", "able", "ables", "ador", "adora", "adores", "adoras", "acion", "aciones", "amiento", "amientos", "or", "o"],
  er: ["or", "ante", "antes", "ible", "ibles", "edor", "edora", "imiento", "imientos"],
  ir: ["or", "ante", "antes", "ible", "ibles", "idor", "idora", "imiento", "imientos"],
};

/**
 * Exclusiones léxicas verificadas en auditoría: pares que cumplen el patrón
 * formal pero no son parentesco morfológico real en español.
 * Formato "lema>forma": motivo.
 */
export const DERIVATION_EXCLUSIONS: Record<string, string> = {
  "saber>sabor": "falso positivo léxico: sabor no deriva de saber",
  "probar>probable": "falso positivo léxico: probable no deriva de probar",
  "elegir>elegante": "falso positivo léxico: elegante no deriva de elegir",
  "orar>oro": "falso positivo léxico: oro no deriva de orar",
  "estar>estante": "falso positivo léxico: estante no deriva de estar",
  "estar>estantes": "falso positivo léxico: estantes no deriva de estar",
  "estar>estable": "falso positivo léxico: estable no deriva de estar",
  "estar>estables": "falso positivo léxico: estables no deriva de estar",
  "estar>estacion": "falso positivo léxico: estación no deriva de estar",
  "estar>estaciones": "falso positivo léxico: estaciones no deriva de estar",
  "pastar>pastor": "falso positivo léxico: pastor no deriva de pastar",
  "errar>error": "falso positivo léxico: error no deriva sincrónicamente de errar",
  "importar>importante": "falso positivo léxico: importante no es derivado semántico de importar",
  "importar>importantes": "falso positivo léxico: importantes no es derivado semántico de importar",
  "saber>sabio": "forma irregular: sabio es adjetivo ('sabio'), no pretérito de saber ('supo')",
};

function isVerbByPos(pos: string | undefined, token: string): boolean {
  if (pos !== undefined) return pos.includes("v");
  return /(?:ar|er|ir)$/.test(token);
}

/**
 * Reconstruye posibles infinitivos a partir de una forma conjugada.
 * Sirve para detectar parentesco morfológico (p. ej. amado → amar).
 */
export function verbLemmasForForm(form: string): string[] {
  const out: string[] = [];
  if (!/^[a-z]{3,}$/.test(form)) return out;
  for (const [infinitive, endings] of Object.entries(VERB_ENDINGS) as ["ar" | "er" | "ir", string[]][]) {
    for (const ending of endings) {
      if (!form.endsWith(ending)) continue;
      const stem = form.slice(0, -ending.length);
      if (stem.length >= 2) out.push(stem + infinitive);
    }
  }
  return unique(out);
}

/** Genera candidatos flexivos (sin validar). */
export function inflectionCandidates(token: string, pos?: string): FamilyCandidate[] {
  const out: FamilyCandidate[] = [];
  if (!/^[a-z]+$/.test(token) || token.length < 3) return out;
  const verb = isVerbByPos(pos, token) && token.length >= 4;
  if (verb && token.endsWith("ar")) {
    const stem = token.slice(0, -2);
    for (const e of AR_ENDINGS) out.push({ token: stem + e, relation: "inflection", rule: `verbo -ar: raíz + -${e}`, pattern: e, confidence: "alta" });
  } else if (verb && token.endsWith("er")) {
    const stem = token.slice(0, -2);
    for (const e of ER_ENDINGS) out.push({ token: stem + e, relation: "inflection", rule: `verbo -er: raíz + -${e}`, pattern: e, confidence: "alta" });
  } else if (verb && token.endsWith("ir")) {
    const stem = token.slice(0, -2);
    for (const e of IR_ENDINGS) out.push({ token: stem + e, relation: "inflection", rule: `verbo -ir: raíz + -${e}`, pattern: e, confidence: "alta" });
  } else {
    // Sustantivo/adjetivo: plural regular. No se invierte el género por regla
    // automática (evita falsos positivos como casa → caso); los participios
    // -ado/-ada sí están en las tablas verbales.
    if (/[aeiou]$/.test(token)) {
      out.push({ token: token + "s", relation: "inflection", rule: "plural: +s", pattern: "s", confidence: "alta" });
    } else if (/[lnrdzj]$/.test(token)) {
      out.push({ token: token + "es", relation: "inflection", rule: "plural: +es", pattern: "es", confidence: "alta" });
    }
  }
  return out.filter((c) => c.token !== token && c.token.length >= 2);
}

/** Genera candidatos derivados (sin validar) solo para verbos. */
export function derivationCandidates(token: string, pos?: string): FamilyCandidate[] {
  if (!/^[a-z]+$/.test(token) || token.length < 4) return [];
  const kind = token.endsWith("ar") ? "ar" : token.endsWith("er") ? "er" : token.endsWith("ir") ? "ir" : null;
  if (!kind) return [];
  if (pos !== undefined && !pos.includes("v")) return [];
  const stem = token.slice(0, -2);
  const out: FamilyCandidate[] = [];
  for (const suffix of DERIVATION_SUFFIXES[kind]) {
    out.push({
      token: stem + suffix,
      relation: "derivation",
      rule: `derivación verbal -${kind}: raíz + -${suffix}`,
      pattern: suffix,
      confidence: suffix === "o" ? "media" : "alta",
      stemLength: stem.length,
    } as FamilyCandidate);
  }
  return out.filter((c) => c.token !== token);
}

/**
 * Derivación nominal/adjetiva con patrones cerrados:
 * amor → amoroso/amorosa/amorosos/amorosas, amoroso → amorosamente,
 * amor → enamorar/enamorado/enamorada/enamorados/enamoradas.
 */
export function nominalDerivationCandidates(token: string, pos?: string): FamilyCandidate[] {
  if (!/^[a-z]{3,}$/.test(token)) return [];
  const out: FamilyCandidate[] = [];
  const isAdjective = pos ? pos.includes("a") : false;
  const isNominal = pos ? pos.includes("n") || pos.includes("a") : true;
  if (isNominal && !/(?:oso|osa|osos|osas|able|ables|ible|ibles|mente)$/.test(token)) {
    for (const suffix of ["oso", "osa", "osos", "osas"]) {
      out.push({
        token: token + suffix,
        relation: "derivation",
        rule: `derivación nominal: -${suffix}`,
        pattern: suffix,
        confidence: "alta",
      });
    }
    out.push({
      token: token + "osamente",
      relation: "derivation",
      rule: "derivación nominal adverbial: -osamente",
      pattern: "osamente",
      confidence: "alta",
    });
    // en- + base + ar / ado (enamorar, enamorado)
    for (const suffix of ["ar", "ado", "ada", "ados", "adas"]) {
      out.push({
        token: "en" + token + suffix,
        relation: "derivation",
        rule: `derivación parasintética: en- + raíz + -${suffix}`,
        pattern: `en-...-${suffix}`,
        confidence: "media",
      });
    }
  }
  if (isAdjective && /(?:oso|osa)$/.test(token)) {
    const stem = token.slice(0, -1);
    out.push({
      token: stem + "amente",
      relation: "derivation",
      rule: "derivación adjetival: -mente",
      pattern: "-mente",
      confidence: "alta",
    });
  }
  return out.filter((c) => c.token !== token);
}

function exclusionKey(lemma: string, form: string): string {
  return `${lemma}>${form}`;
}

/** Bases morfológicas posibles de una forma de género/número (amorosa → amoroso). */
function paradigmBases(token: string): string[] {
  const out: string[] = [];
  if (token.endsWith("s")) out.push(token.slice(0, -1));
  if (token.endsWith("as")) out.push(token.slice(0, -2) + "o");
  if (token.endsWith("os")) out.push(token.slice(0, -2) + "o");
  if (token.endsWith("a")) out.push(token.slice(0, -1) + "o");
  return unique(out.filter((b) => b !== token && b.length >= 3));
}

async function freqOf(options: BroadExpansionOptions, token: string): Promise<number | undefined> {
  if (options.getCorpusFreq) return options.getCorpusFreq(token);
  return undefined;
}

/**
 * Reconstruye el infinitivo verificado de una forma conjugada (oraba → orar).
 * Solo acepta un infinitivo presente en el corpus y, si MCR conoce su
 * categoría, que sea verbo. Se prefiere el lema de raíz más corta.
 */
export async function verbLemmaForForm(form: string, options: BroadExpansionOptions): Promise<string | undefined> {
  const candidates: { lemma: string; stemLen: number }[] = [];
  for (const lemma of unique(verbLemmasForForm(form))) {
    if (lemma === form || !/(?:ar|er|ir)$/.test(lemma) || lemma.length < 4) continue;
    const stemLen = lemma.length - 2;
    if (stemLen < 2) continue;
    if (!(await options.hasCorpusToken(lemma))) continue;
    const pos = options.getLemmaPos ? await options.getLemmaPos(lemma) : undefined;
    if (pos !== undefined && !pos.includes("v")) continue;
    candidates.push({ lemma, stemLen });
  }
  candidates.sort((a, b) => a.stemLen - b.stemLen || a.lemma.localeCompare(b.lemma));
  return candidates[0]?.lemma;
}

/**
 * Expande una consulta a su familia léxica verificada.
 * Devuelve siempre el término original en primer lugar.
 */
export async function expandBroad(
  tokens: string[],
  options: BroadExpansionOptions
): Promise<BroadExpansion> {
  const terms: BroadTerm[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (seen.has(token)) continue;
    seen.add(token);
    terms.push({ token, kind: "original", sourceToken: token });
  }
  const variants: BroadTerm[] = [];
  const discarded: BroadDiscard[] = [];
  const discardSeen = new Set<string>();
  const acceptedDerivations = new Set<string>();

  const noteDiscard = (d: BroadDiscard) => {
    const key = `${d.sourceToken}|${d.relation || ""}|${d.token}|${d.reason}`;
    if (discardSeen.has(key)) return;
    discardSeen.add(key);
    discarded.push(d);
  };

  for (const sourceToken of unique(tokens)) {
    if (!/^[a-z]+$/.test(sourceToken) || sourceToken.length < 3) continue;
    const pos = options.getLemmaPos ? await options.getLemmaPos(sourceToken) : undefined;
    const sourceIsVerb = isVerbByPos(pos, sourceToken) && sourceToken.length >= 4;

    // Bases morfológicas: la propia consulta si es lema verbal, o el infinitivo
    // reconstruido si es una forma conjugada (oraba → orar).
    const bases: { base: string; basePos?: string; isVerb: boolean; lemmatized: boolean }[] = [];
    if (sourceIsVerb) {
      bases.push({ base: sourceToken, basePos: pos, isVerb: true, lemmatized: false });
    } else {
      const knownNonVerbLemma = pos !== undefined || (await options.hasLemma(sourceToken));
      if (
        !knownNonVerbLemma &&
        sourceToken.length >= 4 &&
        !/(?:ar|er|ir)$/.test(sourceToken) &&
        !options.isHomographRisk?.(sourceToken)
      ) {
        const lemma = await verbLemmaForForm(sourceToken, options);
        if (lemma) bases.push({ base: lemma, isVerb: true, lemmatized: true });
      }
      if (bases.length === 0) bases.push({ base: sourceToken, basePos: pos, isVerb: false, lemmatized: false });
    }

    for (const { base, basePos, isVerb, lemmatized } of bases) {
    if (lemmatized && base !== sourceToken && !seen.has(base)) {
      seen.add(base);
      variants.push({
        token: base,
        kind: "family",
        sourceToken,
        relation: "inflection",
        rule: `forma conjugada: ${sourceToken} → ${base}`,
        provenance: "lematización verbal verificada en el corpus de BSS",
        confidence: "alta",
      });
    }

    const inflectionList = inflectionCandidates(base, basePos);
    for (const cand of inflectionList) {
      if (seen.has(cand.token)) continue;
      const inflectionExclusion = DERIVATION_EXCLUSIONS[exclusionKey(base, cand.token)];
      if (inflectionExclusion) {
        noteDiscard({ token: cand.token, sourceToken, relation: "inflection", rule: cand.rule, reason: "forma ambigua o falso positivo auditado", detail: inflectionExclusion });
        continue;
      }
      if (options.isHomographRisk?.(cand.token)) {
        noteDiscard({ token: cand.token, sourceToken, relation: "inflection", rule: cand.rule, reason: "homógrafo ambiguo por tildes" });
        continue;
      }
      const present = await options.hasCorpusToken(cand.token);
      if (!present) {
        noteDiscard({ token: cand.token, sourceToken, relation: "inflection", rule: cand.rule, reason: "forma no presente en el corpus" });
        continue;
      }
      seen.add(cand.token);
      variants.push({
        token: cand.token,
        kind: "family",
        sourceToken,
        relation: "inflection",
        rule: cand.rule,
        provenance: "flexión regular verificada en el corpus de BSS",
        confidence: cand.confidence || "alta",
      });
    }

    const derivationList = isVerb
      ? derivationCandidates(base, basePos)
      : nominalDerivationCandidates(base, basePos);
    for (const cand of derivationList) {
      if (seen.has(cand.token)) continue;
      const exclusion = DERIVATION_EXCLUSIONS[exclusionKey(base, cand.token)];
      if (exclusion) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "exclusión léxica auditada", detail: exclusion });
        continue;
      }
      if (options.isHomographRisk?.(cand.token)) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "homógrafo ambiguo por tildes" });
        continue;
      }
      const present = await options.hasCorpusToken(cand.token);
      if (!present) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "forma no presente en el corpus" });
        continue;
      }
      const pattern = cand.pattern || "";
      let lemma = await options.hasLemma(cand.token);
      let paradigmOf: string | undefined;
      if (!lemma) {
        // Formas de género/número de un derivado ya verificado (amorosa ← amoroso).
        for (const base of paradigmBases(cand.token)) {
          if (acceptedDerivations.has(base)) {
            paradigmOf = base;
            lemma = true;
            break;
          }
        }
      }
      if (!lemma && pattern === "osamente") {
        // Adverbio -mente sobre un adjetivo derivado verificado (amoroso → amorosamente).
        const adjBase = base + "oso";
        if (acceptedDerivations.has(adjBase) || (await options.hasLemma(adjBase))) {
          paradigmOf = adjBase;
          lemma = true;
        }
      }
      if (!lemma && pattern === "-mente") {
        if (await options.hasLemma(base)) {
          paradigmOf = base;
          lemma = true;
        }
      }
      if (!lemma) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "no es lema verificado en MCR 3.0" });
        continue;
      }
      const ownPos = options.getLemmaPos ? await options.getLemmaPos(cand.token) : undefined;
      const isAdverbPattern = pattern === "osamente" || pattern === "-mente";
      const candPos =
        ownPos !== undefined
          ? ownPos
          : paradigmOf && !isAdverbPattern && options.getLemmaPos
            ? await options.getLemmaPos(paradigmOf)
            : undefined;
      if (isVerb && pattern === "o") {
        const stemLen = base.length - 2;
        if (stemLen < 3) {
          noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "raíz demasiado corta para derivación -o" });
          continue;
        }
        if (candPos !== undefined && !candPos.includes("n")) {
          noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "categoría incompatible con derivado nominal -o", detail: `categorías MCR: ${candPos}` });
          continue;
        }
      }
      if (isVerb && (pattern === "or" || pattern === "ante" || pattern === "able" || pattern === "ible" || pattern === "ador")) {
        if (candPos !== undefined && !/[na]/.test(candPos)) {
          noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "categoría incompatible con la derivación verbal", detail: `categorías MCR: ${candPos}` });
          continue;
        }
      }
      if (!isVerb && ["oso", "osa", "osos", "osas"].includes(pattern) && candPos !== undefined && !candPos.includes("a")) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "categoría incompatible con derivado adjetival -oso", detail: `categorías MCR: ${candPos}` });
        continue;
      }
      if ((pattern === "osamente" || pattern === "-mente") && candPos !== undefined && !candPos.includes("r")) {
        noteDiscard({ token: cand.token, sourceToken, relation: "derivation", rule: cand.rule, reason: "categoría incompatible con derivado adverbial -mente", detail: `categorías MCR: ${candPos}` });
        continue;
      }
      seen.add(cand.token);
      acceptedDerivations.add(cand.token);
      variants.push({
        token: cand.token,
        kind: "family",
        sourceToken,
        relation: "derivation",
        rule: `${lemmatized ? `${sourceToken} → ${base}: ` : ""}${paradigmOf ? `${cand.rule} (forma de género/número de ${paradigmOf})` : cand.rule}`,
        provenance: paradigmOf
          ? `forma flexionada en el corpus de BSS + base derivada verificada (${paradigmOf}, MCR 3.0)`
          : "patrón morfológico explícito + lema MCR 3.0 + presencia en corpus de BSS",
        confidence: paradigmOf ? "media" : cand.confidence || "alta",
      });
    }
    }
  }
  return { terms: [...terms, ...variants], variants, discarded };
}

export interface RelatedBridgeCandidate {
  token: string;
  relation: FamilyRelation;
  rule: string;
  provenance: string;
}

/**
 * Puente morfológico para la búsqueda relacionada cuando la forma consultada
 * no tiene sinónimos MCR aplicables: reconstruye el infinitivo de una forma
 * conjugada (oraba → orar), los derivados que son lema MCR (orar → oracion)
 * y el singular de un plural (tinieblas → tiniebla).
 * Solo devuelve formas verificadas en el corpus (y en MCR para derivados).
 */
export async function relatedBridgeCandidates(
  token: string,
  options: BroadExpansionOptions
): Promise<RelatedBridgeCandidate[]> {
  const out: RelatedBridgeCandidate[] = [];
  const seen = new Set<string>([token]);
  const add = async (cand: string, relation: FamilyRelation, rule: string) => {
    if (seen.has(cand) || cand.length < 3) return;
    if (options.isHomographRisk?.(cand)) return;
    if (!(await options.hasCorpusToken(cand))) return;
    seen.add(cand);
    out.push({ token: cand, relation, rule, provenance: "puente morfológico verificado en el corpus de BSS" });
  };
  if (!/^[a-z]{3,}$/.test(token)) return out;
  const pos = options.getLemmaPos ? await options.getLemmaPos(token) : undefined;
  const sourceIsVerb = isVerbByPos(pos, token) && token.length >= 4;
  if (sourceIsVerb) {
    for (const cand of derivationCandidates(token, pos)) {
      if (DERIVATION_EXCLUSIONS[exclusionKey(token, cand.token)]) continue;
      if (await options.hasLemma(cand.token)) await add(cand.token, "derivation", cand.rule);
    }
  } else {
    const knownLemma = pos !== undefined || (await options.hasLemma(token));
    if (!knownLemma && token.length >= 4 && !/(?:ar|er|ir)$/.test(token)) {
      const base = await verbLemmaForForm(token, options);
      if (base) {
        await add(base, "inflection", `forma conjugada: ${token} → ${base}`);
        const basePos = options.getLemmaPos ? await options.getLemmaPos(base) : undefined;
        for (const cand of derivationCandidates(base, basePos)) {
          if (DERIVATION_EXCLUSIONS[exclusionKey(base, cand.token)]) continue;
          if (await options.hasLemma(cand.token)) await add(cand.token, "derivation", `${token} → ${base}: ${cand.rule}`);
        }
      }
    }
    // Singular regular de un plural (tinieblas → tiniebla).
    const singulars = token.endsWith("es")
      ? [token.slice(0, -2), token.slice(0, -1)]
      : token.endsWith("s")
        ? [token.slice(0, -1)]
        : [];
    for (const singular of singulars) {
      if (singular.length >= 3) await add(singular, "inflection", `plural → singular: ${token} → ${singular}`);
    }
  }
  return out;
}
