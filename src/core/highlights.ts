/** Resaltados de frase: modelo puro, offsets sobre el texto del versículo. */

export interface PhraseMark {
  start: number;
  end: number;
  color: string;
}

export const HL_COLORS = ["yellow", "green", "blue", "pink", "orange", "purple"] as const;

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
