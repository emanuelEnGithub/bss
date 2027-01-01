/**
 * Detección automática de frases y reglas explícitas de fragmentación.
 *
 * Regla documentada de palabras funcionales: al fragmentar una consulta se
 * descartan las palabras de PARADAS_ES (artículos, preposiciones, conjunciones,
 * pronombres átonos y formas auxiliares muy frecuentes) y los tokens de 1 carácter.
 * Si al aplicar la regla no queda ningún término, se usan todos los tokens.
 */
import { normalizeQuery, tokenizeNormalized } from "./text.ts";

export type PhraseMode = "literal" | "fragmented";

/** Lista cerrada y documentada de palabras funcionales sin valor de búsqueda. */
export const STOPWORDS_ES = new Set([
  "a", "al", "algo", "algun", "alguna", "algunas", "alguno", "algunos",
  "ante", "aqui", "as", "asi", "aun", "aunque",
  "bajo", "bueno",
  "cada", "casi", "como", "con", "contra", "cual", "cuales", "cuando", "cuanto",
  "de", "del", "desde", "donde", "dos", "durante",
  "e", "el", "ella", "ellas", "ello", "ellos", "en", "entre", "era", "eran", "eres", "es", "esa",
  "esas", "ese", "eso", "esos", "esta", "estaba", "estaban", "estado", "estais", "estamos", "estan",
  "estar", "estas", "este", "esto", "estos", "estoy",
  "fue", "fueron", "fui", "fuimos", "ha", "habeis", "haber", "habia", "habian", "habra", "habre",
  "han", "has", "hasta", "hacia", "hay", "he", "hemos",
  "la", "las", "le", "les", "lo", "los",
  "mas", "me", "mi", "mis", "mismo", "mucha", "mucho", "muchos", "muy",
  "nada", "ni", "no", "nos", "nosotros", "nuestra", "nuestro", "nuestros",
  "o", "os", "otra", "otro", "otros",
  "para", "pero", "poco", "por", "porque",
  "que", "quien", "quienes", "quiza",
  "se", "sea", "sean", "ser", "si", "sido", "siempre", "sin", "sino", "sobre", "sois", "somos", "son",
  "soy", "su", "sus",
  "tan", "tambien", "te", "teneis", "tenemos", "tener", "tiene", "tienen", "toda", "todo", "todos", "tu", "tus",
  "un", "una", "unas", "uno", "unos",
  "y", "ya", "yo",
]);

export interface PhraseInfo {
  tokens: string[];
  isPhrase: boolean;
  recommended: PhraseMode;
  contentTokens: string[];
}

/** Analiza una consulta: detecta si es frase y recomienda modalidad. */
export function analyzePhrase(rawQuery: string): PhraseInfo {
  const norm = normalizeQuery(rawQuery);
  const tokens = tokenizeNormalized(norm);
  const isPhrase = tokens.length >= 2;
  // Frases cortas (2–4 palabras): literal. Frases largas (5+): fragmentada.
  const recommended: PhraseMode = tokens.length >= 5 ? "fragmented" : "literal";
  return { tokens, isPhrase, recommended, contentTokens: fragmentTokens(tokens) };
}

/** Tokens con valor de búsqueda según la regla explícita de STOPWORDS_ES. */
export function fragmentTokens(tokens: string[]): string[] {
  const content = tokens.filter((t) => t.length >= 2 && !STOPWORDS_ES.has(t));
  const unique = [...new Set(content)];
  if (unique.length > 0) return unique;
  return [...new Set(tokens)];
}

export interface FragmentPlan {
  /** Fragmentos significativos (tokens con valor de búsqueda). */
  fragments: string[];
  /** Tokens originales de la consulta (incluye funcionales para el resaltado). */
  originalTokens: string[];
  /** Mínimo de fragmentos distintos que debe contener un versículo. */
  minMatches: number;
}

/** Plan de búsqueda fragmentada: fragmentos, mínimo de coincidencias y proximidad. */
export function planFragments(tokens: string[]): FragmentPlan {
  const fragments = fragmentTokens(tokens);
  const minMatches = fragments.length <= 1 ? 1 : Math.ceil(fragments.length / 2);
  return { fragments, originalTokens: [...new Set(tokens)], minMatches };
}
