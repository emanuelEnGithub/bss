/**
 * Resaltados por versículo: modelo puro.
 * Un versículo puede tener un resaltado de versículo completo (`scope: "verse"`) y
 * varios resaltados de frase (`scope: "phrase"`) con offsets sobre el texto.
 */

export interface Highlight {
  id: string;
  scope: "verse" | "phrase";
  start?: number;
  end?: number;
  color: string;
  text?: string;
}

export type HighlightScope = Highlight["scope"];

export interface HighlightTarget {
  scope: HighlightScope;
  color: string;
  start?: number;
  end?: number;
  text?: string;
}

export interface PhraseMark {
  start: number;
  end: number;
  color: string;
}

export const HL_COLORS = ["yellow", "green", "blue", "pink", "orange", "cyan"] as const;

/** Color heredado de versiones anteriores: se acepta al leer y migrar. */
export const LEGACY_HL_COLORS = ["purple"] as const;

export const HL_COLOR_LABELS: Record<string, string> = {
  yellow: "Amarillo",
  green: "Verde",
  blue: "Azul",
  pink: "Rosa",
  orange: "Naranja",
  cyan: "Cian",
  purple: "Lila",
};

export function isHlColor(value: unknown): value is string {
  return (
    typeof value === "string" &&
    ((HL_COLORS as readonly string[]).includes(value) || (LEGACY_HL_COLORS as readonly string[]).includes(value))
  );
}

let idSeq = 0;

/** Id único para un resaltado nuevo (crypto.randomUUID si existe). */
export function newHighlightId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) {
    try {
      return c.randomUUID();
    } catch {
      /* sigue con el contador */
    }
  }
  idSeq += 1;
  return `hl-${Date.now().toString(36)}-${idSeq}`;
}

/**
 * Limpia una lista de resaltados: valida color/rango, conserva como máximo un
 * resaltado de versículo y elimina frases inválidas o solapadas (gana la primera).
 */
export function normalizeHighlights(items: readonly Highlight[] | unknown, length = Number.POSITIVE_INFINITY): Highlight[] {
  if (!Array.isArray(items)) return [];
  const verse: Highlight[] = [];
  const phrases: (Highlight & { start: number; end: number })[] = [];
  items.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const h = raw as Partial<Highlight>;
    if (!isHlColor(h.color)) return;
    const id = typeof h.id === "string" && h.id ? h.id : `hl-auto-${idx}`;
    if (h.scope === "verse") {
      if (verse.length) return;
      const end = Number.isFinite(length) ? length : Number.isFinite(h.end) ? Math.floor(h.end as number) : 0;
      const mark: Highlight = { id, scope: "verse", start: 0, end, color: h.color };
      if (typeof h.text === "string") mark.text = h.text;
      verse.push(mark);
      return;
    }
    if (h.scope !== "phrase") return;
    if (!Number.isFinite(h.start) || !Number.isFinite(h.end)) return;
    const start = Math.max(0, Math.floor(h.start as number));
    const end = Math.min(length, Math.floor(h.end as number));
    if (end <= start) return;
    const mark: Highlight & { start: number; end: number } = { id, scope: "phrase", start, end, color: h.color };
    if (typeof h.text === "string") mark.text = h.text;
    phrases.push(mark);
  });
  phrases.sort((a, b) => a.start - b.start || a.end - b.end);
  const outPhrases: Highlight[] = [];
  let lastEnd = -1;
  for (const p of phrases) {
    if (p.start < lastEnd) continue;
    outPhrases.push(p);
    lastEnd = p.end;
  }
  return [...verse, ...outPhrases];
}

/** Copiar: texto plano + referencia (p. ej. `texto — Génesis 1:1 (RV1909)`). */
export function formatCopyText(text: string, reference: string): string {
  return `${text.trim()} — ${reference}`;
}

/** Citar: cita en Markdown (`> texto\n> — ref (versión)`). */
export function formatCiteMarkdown(text: string, reference: string): string {
  const body = text.trim().replace(/\r?\n/g, "\n> ");
  return `> ${body}\n> — ${reference}`;
}

/** Convierte las marcas antiguas `{start,end,color}` en resaltados de frase con id. */
export function migrateLegacyMarks(raw: unknown, length = Number.POSITIVE_INFINITY): Highlight[] {
  if (!Array.isArray(raw)) return [];
  const items: Highlight[] = [];
  raw.forEach((m, i) => {
    if (!m || typeof m !== "object") return;
    const src = m as { start?: number; end?: number; color?: string; text?: string };
    if (!Number.isFinite(src.start) || !Number.isFinite(src.end) || !isHlColor(src.color)) return;
    const item: Highlight = {
      id: `legacy-${i}-${src.start}-${src.end}`,
      scope: "phrase",
      start: src.start,
      end: src.end,
      color: src.color,
    };
    if (typeof src.text === "string") item.text = src.text;
    items.push(item);
  });
  return normalizeHighlights(items, length);
}

/** Resaltados de frase (para pintar `<mark>`). */
export function phraseMarks(highlights: readonly Highlight[]): PhraseMark[] {
  return highlights
    .filter((h) => h.scope === "phrase" && Number.isFinite(h.start) && Number.isFinite(h.end))
    .map((h) => ({ start: h.start as number, end: h.end as number, color: h.color }));
}

export function verseHighlightOf(highlights: readonly Highlight[]): Highlight | undefined {
  return highlights.find((h) => h.scope === "verse");
}

/** ¿Hay alguna frase resaltada que toque el rango [start, end)? */
export function hasPhraseInRange(highlights: readonly Highlight[], start: number, end: number): boolean {
  return highlights.some((h) => h.scope === "phrase" && (h.start as number) < end && (h.end as number) > start);
}

/**
 * Quita SOLO un resaltado de frase: el de rango exacto si existe; si no, el que
 * más se solape con la selección. Nunca toca el resaltado de versículo ni otras frases.
 */
export function removePhraseInRange(
  highlights: readonly Highlight[],
  start: number,
  end: number,
  length = Number.POSITIVE_INFINITY
): Highlight[] {
  const base = normalizeHighlights(highlights, length);
  const overlapping = base.filter(
    (h) => h.scope === "phrase" && (h.start as number) < end && (h.end as number) > start
  );
  if (!overlapping.length) return base;
  const victim =
    overlapping.find((h) => h.start === start && h.end === end) ||
    overlapping
      .slice()
      .sort((a, b) => {
        const oa = Math.min(a.end as number, end) - Math.max(a.start as number, start);
        const ob = Math.min(b.end as number, end) - Math.max(b.start as number, start);
        return ob - oa || Math.abs((a.start as number) - start) - Math.abs((b.start as number) - start);
      })[0];
  return base.filter((h) => h !== victim);
}

/** Quita solo el resaltado de versículo completo. */
export function removeVerseHighlight(highlights: readonly Highlight[], length = Number.POSITIVE_INFINITY): Highlight[] {
  return normalizeHighlights(highlights, length).filter((h) => h.scope !== "verse");
}

/**
 * Aplica o quita (toggle) un color al objetivo:
 * - Si el objetivo ya tiene ese mismo color, se quita solo ese resaltado.
 * - Si tiene otro color, se cambia solo ese resaltado.
 * - Si no existe, se añade; en frases, reemplaza solo frases solapadas.
 * Nunca modifica el resaltado de versículo al tocar una frase (ni al revés).
 */
export function toggleHighlight(
  highlights: readonly Highlight[],
  target: HighlightTarget,
  length: number,
  id?: string
): Highlight[] {
  const base = normalizeHighlights(highlights, length);
  if (!isHlColor(target.color)) return base;

  if (target.scope === "verse") {
    const existing = base.find((h) => h.scope === "verse");
    if (existing) {
      if (existing.color === target.color) return base.filter((h) => h !== existing);
      return base.map((h) => (h === existing ? { ...h, color: target.color } : h));
    }
    const mark: Highlight = { id: id || newHighlightId(), scope: "verse", start: 0, end: length, color: target.color };
    if (target.text) mark.text = target.text;
    return normalizeHighlights([mark, ...base], length);
  }

  if (!Number.isFinite(target.start) || !Number.isFinite(target.end)) return base;
  const start = Math.max(0, Math.floor(target.start as number));
  const end = Math.min(length, Math.floor(target.end as number));
  if (end <= start) return base;

  const exact = base.find((h) => h.scope === "phrase" && h.start === start && h.end === end);
  if (exact) {
    if (exact.color === target.color) return base.filter((h) => h !== exact);
    return base.map((h) => (h === exact ? { ...h, color: target.color } : h));
  }

  const mark: Highlight = { id: id || newHighlightId(), scope: "phrase", start, end, color: target.color };
  if (target.text) mark.text = target.text;
  const kept = base.filter((h) => h.scope === "verse" || (h.end as number) <= start || (h.start as number) >= end);
  return normalizeHighlights([...kept, mark], length);
}

/* ---------- Utilidades antiguas de pintado (marcas de frase) ---------- */

export interface MarkSlice {
  text: string;
  color: string | null;
}

/** Ordena, recorta y elimina marcas inválidas o solapadas (gana la primera). */
export function normalizeMarks(marks: readonly PhraseMark[], length: number): PhraseMark[] {
  const clean = marks
    .filter((m) => Number.isFinite(m.start) && Number.isFinite(m.end) && m.end > m.start && isHlColor(m.color))
    .map((m) => ({ start: Math.max(0, Math.floor(m.start)), end: Math.min(length, Math.floor(m.end)), color: m.color }))
    .filter((m) => m.end > m.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out: PhraseMark[] = [];
  for (const m of clean) {
    const last = out[out.length - 1];
    if (last && m.start < last.end) continue;
    out.push(m);
  }
  return out;
}

/** Añade una marca y quita las que se solapen con ella. */
export function addMark(marks: readonly PhraseMark[], mark: PhraseMark, length: number): PhraseMark[] {
  const next = marks.filter((m) => mark.end <= m.start || mark.start >= m.end);
  next.push(mark);
  return normalizeMarks(next, length);
}

/** Marcas que tocan el rango [start, end). */
export function marksInRange(marks: readonly PhraseMark[], start: number, end: number): PhraseMark[] {
  return marks.filter((m) => m.start < end && m.end > start);
}

export function removeMarksInRange(marks: readonly PhraseMark[], start: number, end: number): PhraseMark[] {
  return marks.filter((m) => !(m.start < end && m.end > start));
}

/** Parte el texto en tramos con color para pintar `<mark>`. */
export function splitMarks(text: string, marks: readonly PhraseMark[]): MarkSlice[] {
  const valid = normalizeMarks(marks, text.length);
  const slices: MarkSlice[] = [];
  let cursor = 0;
  for (const m of valid) {
    if (m.start > cursor) slices.push({ text: text.slice(cursor, m.start), color: null });
    slices.push({ text: text.slice(m.start, m.end), color: m.color });
    cursor = m.end;
  }
  if (cursor < text.length) slices.push({ text: text.slice(cursor), color: null });
  return slices;
}

/* ---------- Resaltado por rangos de caracteres (modelo nuevo) ---------- */

export interface HighlightRange {
  id: string;
  start: number;
  end: number;
  color: string;
}

export interface RangeInput {
  start: number;
  end: number;
}

function clampRange(range: RangeInput | null | undefined, length = Number.POSITIVE_INFINITY): RangeInput | null {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return null;
  const max = Number.isFinite(length) ? Math.max(0, Math.floor(length)) : Number.POSITIVE_INFINITY;
  const start = Math.max(0, Math.floor(range.start));
  const end = Math.min(max, Math.floor(range.end));
  if (end <= start) return null;
  return { start, end };
}

/**
 * Limpia una lista de intervalos: valida color/offsets, ordena, recorta al largo
 * del texto, elimina solapes (gana el primero) y fusiona intervalos contiguos del
 * mismo color.
 */
export function normalizeRanges(
  items: readonly HighlightRange[] | unknown,
  length = Number.POSITIVE_INFINITY
): HighlightRange[] {
  if (!Array.isArray(items)) return [];
  const max = Number.isFinite(length) ? Math.max(0, Math.floor(length)) : Number.POSITIVE_INFINITY;
  const clean: HighlightRange[] = [];
  items.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const r = raw as Partial<HighlightRange>;
    if (!isHlColor(r.color)) return;
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) return;
    const start = Math.max(0, Math.floor(r.start as number));
    const end = Math.min(max, Math.floor(r.end as number));
    if (end <= start) return;
    const id = typeof r.id === "string" && r.id ? r.id : `hl-auto-${idx}`;
    clean.push({ id, start, end, color: r.color });
  });
  clean.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: HighlightRange[] = [];
  for (const r of clean) {
    const last = out[out.length - 1];
    if (!last) {
      out.push({ ...r });
      continue;
    }
    if (r.start < last.end) {
      // Solape: gana el intervalo anterior; el posterior se recorta o se descarta.
      if (r.end <= last.end) continue;
      if (r.color === last.color) {
        last.end = r.end;
        continue;
      }
      out.push({ ...r, start: last.end });
      continue;
    }
    if (r.start === last.end && r.color === last.color) {
      last.end = r.end;
      continue;
    }
    out.push({ ...r });
  }
  return out;
}

/**
 * Resta [start, end) de todos los intervalos existentes, dividiendo los que
 * quedan partidos en dos. Ejemplo: [0,7] verde menos [0,5) deja [5,7] verde.
 */
export function subtractRange(
  ranges: readonly HighlightRange[],
  range: RangeInput,
  length = Number.POSITIVE_INFINITY
): HighlightRange[] {
  const clean = normalizeRanges(ranges, length);
  const cut = clampRange(range, length);
  if (!cut) return clean;
  const out: HighlightRange[] = [];
  for (const r of clean) {
    if (r.end <= cut.start || r.start >= cut.end) {
      out.push({ ...r });
      continue;
    }
    const left = r.start < cut.start ? { ...r, end: cut.start } : null;
    const right = r.end > cut.end ? { ...r, start: cut.end } : null;
    if (left && right) {
      out.push(left);
      out.push({ ...right, id: newHighlightId() });
    } else if (left) {
      out.push(left);
    } else if (right) {
      out.push(right);
    }
  }
  return normalizeRanges(out, length);
}

/** Quita cualquier resaltado dentro de [start, end) dividiendo los intervalos solapados. */
export function removeHighlight(
  ranges: readonly HighlightRange[],
  range: RangeInput,
  length = Number.POSITIVE_INFINITY
): HighlightRange[] {
  return subtractRange(ranges, range, length);
}

/**
 * Aplica un color al rango: resta el rango de los intervalos existentes (los del
 * mismo color se recortan y se fusionan de nuevo; los de otro color se sustituyen
 * o se parten alrededor) y coloca el nuevo intervalo fusionando contiguos.
 */
export function applyHighlight(
  ranges: readonly HighlightRange[],
  range: RangeInput,
  color: string,
  length = Number.POSITIVE_INFINITY,
  id?: string
): HighlightRange[] {
  const clean = normalizeRanges(ranges, length);
  if (!isHlColor(color)) return clean;
  const target = clampRange(range, length);
  if (!target) return clean;
  const rest = subtractRange(clean, target, length);
  const mark: HighlightRange = {
    id: id || newHighlightId(),
    start: target.start,
    end: target.end,
    color,
  };
  return normalizeRanges([...rest, mark], length);
}

/** Color que cubre por completo el rango (sin huecos ni otro color), o null. */
export function colorForRange(
  ranges: readonly HighlightRange[],
  range: RangeInput,
  length = Number.POSITIVE_INFINITY
): string | null {
  const clean = normalizeRanges(ranges, length);
  const target = clampRange(range, length);
  if (!target) return null;
  let cursor = target.start;
  let found: string | null = null;
  for (const r of clean) {
    if (r.end <= cursor) continue;
    if (r.start > cursor) return null;
    if (found === null) found = r.color;
    else if (found !== r.color) return null;
    cursor = Math.min(r.end, target.end);
    if (cursor >= target.end) return found;
  }
  return null;
}

/**
 * Alterna un color sobre el rango: si toda la selección ya tiene ese color, lo
 * quita; si no, lo aplica (sustituyendo otros colores dentro de la selección).
 */
export function toggleColor(
  ranges: readonly HighlightRange[],
  range: RangeInput,
  color: string,
  length = Number.POSITIVE_INFINITY,
  id?: string
): HighlightRange[] {
  const clean = normalizeRanges(ranges, length);
  if (!isHlColor(color)) return clean;
  const target = clampRange(range, length);
  if (!target) return clean;
  if (colorForRange(clean, target, length) === color) return subtractRange(clean, target, length);
  return applyHighlight(clean, target, color, length, id);
}

/* ---------- Palabras, migración y render de rangos ---------- */

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

export function isWordChar(ch: string): boolean {
  return !!ch && WORD_CHAR_RE.test(ch);
}

/**
 * Devuelve los límites de la palabra que rodea/contiene la posición `offset`
 * (frontera de carácter 0..text.length). Si la posición cae en un espacio o
 * signo, elige la palabra más cercana.
 */
export function wordRangeAt(text: string, offset: number): { start: number; end: number } {
  const len = text.length;
  if (!len) return { start: 0, end: 0 };
  const safeOffset = Math.max(0, Math.min(len, Math.floor(offset)));
  let idx = Math.min(len - 1, safeOffset);
  if (!isWordChar(text[idx])) {
    if (idx > 0 && isWordChar(text[idx - 1])) {
      idx -= 1;
    } else {
      let right = idx;
      while (right < len && !isWordChar(text[right])) right += 1;
      if (right < len) {
        idx = right;
      } else {
        let left = idx;
        while (left >= 0 && !isWordChar(text[left])) left -= 1;
        if (left < 0) return { start: safeOffset, end: safeOffset };
        idx = left;
      }
    }
  }
  let start = idx;
  while (start > 0 && isWordChar(text[start - 1])) start -= 1;
  let end = idx + 1;
  while (end < len && isWordChar(text[end])) end += 1;
  return { start, end };
}

/**
 * Migra el modelo antiguo (versículo completo + frases) a rangos no solapados:
 * el versículo completo pasa a ser [0, length] y cada frase se aplica encima,
 * partiendo el rango del versículo cuando el color es distinto.
 */
export function highlightsToRanges(
  marks: readonly Highlight[],
  length = Number.POSITIVE_INFINITY
): HighlightRange[] {
  const clean = normalizeHighlights(marks, length);
  let ranges: HighlightRange[] = [];
  const verse = clean.find((h) => h.scope === "verse");
  if (verse) {
    const end = Number.isFinite(length) ? Math.floor(length) : Math.floor(verse.end ?? 0);
    if (end > 0) ranges = [{ id: verse.id, start: 0, end, color: verse.color }];
  }
  for (const h of clean) {
    if (h.scope !== "phrase") continue;
    ranges = applyHighlight(
      ranges,
      { start: h.start as number, end: h.end as number },
      h.color,
      length,
      h.id
    );
  }
  return normalizeRanges(ranges, length);
}

/** Convierte rangos al modelo antiguo de frases (compatibilidad de lectura). */
export function rangesToHighlights(ranges: readonly HighlightRange[]): Highlight[] {
  return normalizeRanges(ranges).map((r) => ({
    id: r.id,
    scope: "phrase",
    start: r.start,
    end: r.end,
    color: r.color,
  }));
}

function escapeHighlightHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSelectionChunk(text: string, start: number, end: number, sel: RangeInput | null): string {
  if (end <= start) return "";
  if (!sel || end <= sel.start || start >= sel.end) return escapeHighlightHtml(text.slice(start, end));
  const points = new Set<number>([start, end]);
  if (sel.start > start && sel.start < end) points.add(sel.start);
  if (sel.end > start && sel.end < end) points.add(sel.end);
  const sorted = [...points].sort((a, b) => a - b);
  let html = "";
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const chunk = escapeHighlightHtml(text.slice(a, b));
    if (a >= sel.start && b <= sel.end) html += `<span class="sel">${chunk}</span>`;
    else html += chunk;
  }
  return html;
}

/**
 * Renderiza el texto del versículo envolviendo exactamente cada rango en
 * `<span class="hl hl-{color}">`. Si hay selección, los tramos seleccionados se
 * envuelven en `<span class="sel">` (anidados dentro del resaltado si coincide).
 */
export function renderHighlightHtml(
  text: string,
  ranges: readonly HighlightRange[],
  selection?: RangeInput | null,
  length = text.length
): string {
  const clean = normalizeRanges(ranges, length);
  const sel = clampRange(selection ?? null, length);
  let html = "";
  let cursor = 0;
  for (const r of clean) {
    if (r.start > cursor) {
      html += renderSelectionChunk(text, cursor, r.start, sel);
    }
    const inner = renderSelectionChunk(text, r.start, r.end, sel);
    html += `<span class="hl hl-${r.color}">${inner}</span>`;
    cursor = r.end;
  }
  if (cursor < text.length) {
    html += renderSelectionChunk(text, cursor, text.length, sel);
  }
  return html;
}
