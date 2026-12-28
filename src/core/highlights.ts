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

export const HL_COLORS = ["yellow", "green", "blue", "pink", "orange", "purple"] as const;

export const HL_COLOR_LABELS: Record<string, string> = {
  yellow: "Amarillo",
  green: "Verde",
  blue: "Azul",
  pink: "Rosa",
  orange: "Naranja",
  purple: "Morado",
};

export function isHlColor(value: unknown): value is string {
  return typeof value === "string" && (HL_COLORS as readonly string[]).includes(value);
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
    .filter((m) => Number.isFinite(m.start) && Number.isFinite(m.end) && m.end > m.start && HL_COLORS.includes(m.color as (typeof HL_COLORS)[number]))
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
