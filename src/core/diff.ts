/**
 * Diff por palabras, sin dependencias.
 * Compara dos textos y devuelve las partes: igual, añadida (en B) o quitada (en A).
 * Unidad de comparación: la palabra (separada por espacios).
 */

export type DiffKind = "same" | "add" | "del";

export interface DiffPart {
  kind: DiffKind;
  text: string;
}

function tokenize(text: string): string[] {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Tabla LCS (subsecuencia común más larga) entre dos listas de tokens. */
function lcsMatrix(a: string[], b: string[]): Uint16Array[] {
  const rows: Uint16Array[] = [];
  for (let i = 0; i <= a.length; i++) rows.push(new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      rows[i][j] =
        a[i] === b[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    }
  }
  return rows;
}

/** Diff por palabras entre el texto A y el texto B. */
export function diffWords(a: string, b: string): DiffPart[] {
  const left = tokenize(a);
  const right = tokenize(b);
  const parts: DiffPart[] = [];

  const push = (kind: DiffKind, word: string): void => {
    const last = parts[parts.length - 1];
    if (last && last.kind === kind) last.text += ` ${word}`;
    else parts.push({ kind, text: word });
  };

  if (left.length === 0 || right.length === 0) {
    for (const w of left) push("del", w);
    for (const w of right) push("add", w);
    return parts;
  }

  const table = lcsMatrix(left, right);
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      push("same", left[i]);
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      push("del", left[i]);
      i++;
    } else {
      push("add", right[j]);
      j++;
    }
  }
  while (i < left.length) push("del", left[i++]);
  while (j < right.length) push("add", right[j++]);

  return parts;
}

/** Texto plano legible del diff (para pruebas o exportar). */
export function diffToPlainText(parts: DiffPart[]): string {
  return parts
    .map((p) => (p.kind === "add" ? `[+${p.text}]` : p.kind === "del" ? `[-${p.text}]` : p.text))
    .join(" ");
}
