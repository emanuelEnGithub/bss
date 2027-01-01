/**
 * Normalización y tokenización compartidas por el buscador (hilo principal y worker).
 * Debe coincidir con utils/build-search-index-v2.mjs y utils/build-mcr-es.mjs.
 */

export function normalizeQuery(q: string): string {
  return String(q ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tokens normalizados: [a-z0-9]+ (una palabra = un token). */
export function tokenizeNormalized(normText: string): string[] {
  return normText.match(/[a-z0-9]+/g) ?? [];
}

/** Shard del índice invertido para un token: sus dos primeros caracteres. */
export function invPrefix(token: string): string {
  const p = token.slice(0, 2);
  return /^[a-z0-9]{2}$/.test(p) ? p : "__";
}

export interface TextToken {
  /** Forma normalizada (minúsculas, sin tildes). */
  norm: string;
  /** Posición inicial en el texto original. */
  start: number;
  /** Posición final (exclusiva) en el texto original. */
  end: number;
}

/**
 * Tokeniza el texto original conservando los desplazamientos de caracteres,
 * para resaltar sin alterar el texto mostrado.
 */
export function tokenizeWithOffsets(text: string): TextToken[] {
  const out: TextToken[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const norm = normalizeQuery(m[0]);
    const tokens = tokenizeNormalized(norm);
    if (tokens.length === 1 && tokens[0] === norm) {
      out.push({ norm, start: m.index, end: m.index + m[0].length });
    }
  }
  return out;
}

/** Localiza la primera aparición de una secuencia de tokens normalizados. */
export function findTokenSequence(tokens: string[], sequence: string[]): number {
  if (sequence.length === 0 || tokens.length < sequence.length) return -1;
  outer: for (let i = 0; i <= tokens.length - sequence.length; i++) {
    for (let j = 0; j < sequence.length; j++) {
      if (tokens[i + j] !== sequence[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export function countTokenSequence(tokens: string[], sequence: string[]): number {
  if (sequence.length === 0) return 0;
  let count = 0;
  for (let i = 0; i <= tokens.length - sequence.length; i++) {
    let ok = true;
    for (let j = 0; j < sequence.length; j++) {
      if (tokens[i + j] !== sequence[j]) {
        ok = false;
        break;
      }
    }
    if (ok) count += 1;
  }
  return count;
}
