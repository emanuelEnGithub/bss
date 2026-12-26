// Diff por palabras sin dependencias externas (LCS).
// Compara A (base) con B (nueva): "del" = solo en A (rojo), "add" = solo en B (verde).

export type DiffType = "same" | "add" | "del";

export interface DiffPart {
  type: DiffType;
  text: string;
  /** Palabras que forman el bloque (para renderizar con espacios). */
  words: string[];
}

export function tokenizeWords(text: string): string[] {
  const trimmed = String(text ?? "").trim();
  return trimmed ? trimmed.split(/\s+/) : [];
}

/** Devuelve la secuencia de operaciones (en orden) del diff por palabras. */
export function diffWords(a: string, b: string): DiffPart[] {
  const wa = tokenizeWords(a);
  const wb = tokenizeWords(b);
  const n = wa.length;
  const m = wb.length;

  // LCS con tabla (n+1) x (m+1). Los versículos son cortos.
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = wa[i] === wb[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const ops: { type: DiffType; word: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (wa[i] === wb[j]) {
      ops.push({ type: "same", word: wa[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      ops.push({ type: "del", word: wa[i] });
      i++;
    } else {
      ops.push({ type: "add", word: wb[j] });
      j++;
    }
  }
  while (i < n) {
    ops.push({ type: "del", word: wa[i++] });
  }
  while (j < m) {
    ops.push({ type: "add", word: wb[j++] });
  }

  const parts: DiffPart[] = [];
  for (const op of ops) {
    const last = parts[parts.length - 1];
    if (last && last.type === op.type) {
      last.words.push(op.word);
      last.text = last.words.join(" ");
    } else {
      parts.push({ type: op.type, text: op.word, words: [op.word] });
    }
  }
  return parts;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** HTML del diff: palabras añadidas en verde, eliminadas en rojo. */
export function renderDiffHtml(a: string, b: string): string {
  const parts = diffWords(a, b);
  return parts
    .map((p) => {
      const text = escapeHtml(p.text);
      if (p.type === "add") return `<ins class="diff-add">${text}</ins>`;
      if (p.type === "del") return `<del class="diff-del">${text}</del>`;
      return `<span class="diff-same">${text}</span>`;
    })
    .join(" ");
}
