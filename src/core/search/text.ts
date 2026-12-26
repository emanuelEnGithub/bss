/**
 * Normalización y tokenización compartidas por el buscador (hilo principal y worker).
 * Debe coincidir con utils/build-search-index.mjs.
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
  return token.slice(0, 2);
}
