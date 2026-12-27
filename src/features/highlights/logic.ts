/** Lógica pura de resaltados y acciones custom (sin DOM ni IndexedDB). */

export type HighlightColor = "yellow" | "green" | "blue" | "pink" | "purple" | "orange";

export const HIGHLIGHT_COLORS: readonly HighlightColor[] = ["yellow", "green", "blue", "pink", "purple", "orange"];

export const COLOR_LABELS: Record<HighlightColor, string> = {
  yellow: "Amarillo",
  green: "Verde",
  blue: "Azul",
  pink: "Rosa",
  purple: "Morado",
  orange: "Naranja",
};

export interface Highlight {
  id: string;
  versionId: string;
  bookFile: string;
  chapter: number;
  verse: number;
  segmentId?: string;
  scope: "verse" | "phrase";
  start?: number;
  end?: number;
  color: HighlightColor;
  text: string;
  ref: string;
  note?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomAction {
  id: string;
  name: string;
  icon?: string;
  template: string;
  enabled: boolean;
  order: number;
  share?: boolean;
}

export interface BuiltinActionState {
  enabled: boolean;
  order: number;
}

export interface HighlightSettings {
  defaultColor: HighlightColor;
  builtinActions: Record<string, BuiltinActionState>;
  citationTemplate: string;
}

export interface BuiltinActionDef {
  id: string;
  name: string;
}

export const BUILTIN_ACTIONS: readonly BuiltinActionDef[] = [
  { id: "resaltar", name: "Resaltar" },
  { id: "quitar-resaltado", name: "Quitar resaltado" },
  { id: "copiar-versiculo", name: "Copiar versículo" },
  { id: "copiar-cita", name: "Copiar cita" },
  { id: "compartir", name: "Compartir" },
  { id: "crear-nota", name: "Crear nota" },
];

export const DEFAULT_CITATION_TEMPLATE = `"{text}" — {ref} ({version})`;
export const DEFAULT_VERSE_COPY_TEMPLATE = "{text} — {ref}";

export function defaultSettings(): HighlightSettings {
  const builtinActions: Record<string, BuiltinActionState> = {};
  BUILTIN_ACTIONS.forEach((b, index) => {
    builtinActions[b.id] = { enabled: true, order: index };
  });
  return { defaultColor: "yellow", builtinActions, citationTemplate: DEFAULT_CITATION_TEMPLATE };
}

export function isValidColor(value: unknown): value is HighlightColor {
  return typeof value === "string" && (HIGHLIGHT_COLORS as readonly string[]).includes(value);
}

export function normalizeColor(value: unknown, fallback: HighlightColor = "yellow"): HighlightColor {
  return isValidColor(value) ? value : fallback;
}

export function normalizeSettings(raw: unknown): HighlightSettings {
  const base = defaultSettings();
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: HighlightSettings = {
    defaultColor: normalizeColor(obj.defaultColor, base.defaultColor),
    builtinActions: { ...base.builtinActions },
    citationTemplate:
      typeof obj.citationTemplate === "string" && obj.citationTemplate.trim() ? obj.citationTemplate : base.citationTemplate,
  };
  const stored = obj.builtinActions && typeof obj.builtinActions === "object" ? (obj.builtinActions as Record<string, unknown>) : {};
  for (const id of Object.keys(base.builtinActions)) {
    const entry = stored[id];
    if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      out.builtinActions[id] = {
        enabled: typeof e.enabled === "boolean" ? e.enabled : base.builtinActions[id].enabled,
        order:
          typeof e.order === "number" && Number.isFinite(e.order) ? e.order : base.builtinActions[id].order,
      };
    }
  }
  return out;
}

export interface PhraseOffsets {
  start: number;
  end: number;
  text: string;
}

/**
 * Calcula los offsets de una selección dentro del texto plano de un versículo.
 * `before` es el texto del versículo anterior a la selección; `selected` es el texto seleccionado.
 */
export function computePhraseOffsets(verseText: string, before: string, selected: string): PhraseOffsets | null {
  if (typeof verseText !== "string" || typeof before !== "string" || typeof selected !== "string") return null;
  if (selected.length <= 1) return null;
  if (!selected.trim()) return null;
  const start = before.length;
  const end = start + selected.length;
  if (start < 0 || end > verseText.length) return null;
  if (verseText.slice(start, end) !== selected) return null;
  return { start, end, text: selected };
}

export function escapeText(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

export interface PhraseMark {
  id: string;
  start: number;
  end: number;
  color: HighlightColor;
}

/** Devuelve el HTML seguro del versículo con `<mark>` para las frases indicadas (sin solapes). */
export function renderPhraseMarkup(plainText: string, phrases: readonly PhraseMark[]): string {
  const text = String(plainText ?? "");
  const valid = (phrases || [])
    .filter(
      (p) =>
        p &&
        Number.isInteger(p.start) &&
        Number.isInteger(p.end) &&
        p.start >= 0 &&
        p.end <= text.length &&
        p.end > p.start &&
        isValidColor(p.color)
    )
    .slice()
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const accepted: PhraseMark[] = [];
  let cursor = 0;
  for (const p of valid) {
    if (p.start < cursor) continue;
    accepted.push(p);
    cursor = p.end;
  }

  let out = "";
  let pos = 0;
  for (const p of accepted) {
    if (p.start > pos) out += escapeText(text.slice(pos, p.start));
    out += `<mark class="hl-mark hl-c-${p.color}" data-hl-id="${escapeAttr(p.id)}">${escapeText(text.slice(p.start, p.end))}</mark>`;
    pos = p.end;
  }
  if (pos < text.length) out += escapeText(text.slice(pos));
  return out;
}

export interface TemplateData {
  text: string;
  ref: string;
  version: string;
  book: string;
  chapter: number | string;
  verse: number | string;
}

/** Sustituye los marcadores {text}, {ref}, {version}, {book}, {chapter}, {verse} en una plantilla. */
export function renderTemplate(template: string, data: TemplateData): string {
  const map: Record<string, string> = {
    text: data?.text ?? "",
    ref: data?.ref ?? "",
    version: data?.version ?? "",
    book: data?.book ?? "",
    chapter: String(data?.chapter ?? ""),
    verse: String(data?.verse ?? ""),
  };
  return String(template ?? "").replace(/\{(text|ref|version|book|chapter|verse)\}/g, (_, key: string) => map[key] ?? "");
}

export interface VerseKey {
  versionId: string;
  bookFile: string;
  chapter: number;
  verse: number;
}

export interface VerseTarget extends VerseKey {
  segmentId?: string;
  color: HighlightColor;
  text: string;
  ref: string;
  note?: string;
}

export interface PhraseTarget extends VerseKey {
  segmentId?: string;
  start: number;
  end: number;
  text: string;
  ref: string;
  color: HighlightColor;
  note?: string;
}

export function sameVerseKey(a: VerseKey, b: VerseKey): boolean {
  return (
    a.versionId === b.versionId &&
    a.bookFile === b.bookFile &&
    a.chapter === b.chapter &&
    a.verse === b.verse
  );
}

export function findVerseHighlight(list: readonly Highlight[], key: VerseKey): Highlight | undefined {
  return list.find((h) => h.scope === "verse" && sameVerseKey(h, key));
}

export interface ToggleResult {
  list: Highlight[];
  action: "added" | "updated" | "removed";
  highlight: Highlight;
}

/** Añade, cambia de color o quita (mismo color) el resaltado de un versículo. */
export function toggleVerseHighlight(
  list: readonly Highlight[],
  target: VerseTarget,
  now: string,
  newId: string
): ToggleResult {
  const existing = findVerseHighlight(list, target);
  if (existing) {
    if (existing.color === target.color) {
      return { list: list.filter((h) => h.id !== existing.id), action: "removed", highlight: existing };
    }
    const updated: Highlight = {
      ...existing,
      color: target.color,
      text: target.text,
      ref: target.ref,
      segmentId: target.segmentId ?? existing.segmentId,
      updatedAt: now,
    };
    return { list: list.map((h) => (h.id === existing.id ? updated : h)), action: "updated", highlight: updated };
  }
  const item: Highlight = {
    id: newId,
    versionId: target.versionId,
    bookFile: target.bookFile,
    chapter: target.chapter,
    verse: target.verse,
    scope: "verse",
    color: target.color,
    text: target.text,
    ref: target.ref,
    createdAt: now,
    updatedAt: now,
  };
  if (target.segmentId) item.segmentId = target.segmentId;
  if (target.note) item.note = target.note;
  return { list: [...list, item], action: "added", highlight: item };
}

export function removeVerseHighlight(list: readonly Highlight[], key: VerseKey): Highlight[] {
  return list.filter((h) => !(h.scope === "verse" && sameVerseKey(h, key)));
}

export function samePhraseRange(a: Highlight, b: PhraseTarget): boolean {
  return (
    a.scope === "phrase" &&
    sameVerseKey(a, b) &&
    a.start === b.start &&
    a.end === b.end
  );
}

/** Añade, cambia de color o quita (mismo color) el resaltado de una frase. */
export function togglePhraseHighlight(
  list: readonly Highlight[],
  target: PhraseTarget,
  now: string,
  newId: string
): ToggleResult {
  const existing = list.find((h) => samePhraseRange(h, target));
  if (existing) {
    if (existing.color === target.color) {
      return { list: list.filter((h) => h.id !== existing.id), action: "removed", highlight: existing };
    }
    const updated: Highlight = {
      ...existing,
      color: target.color,
      text: target.text,
      ref: target.ref,
      segmentId: target.segmentId ?? existing.segmentId,
      updatedAt: now,
    };
    return { list: list.map((h) => (h.id === existing.id ? updated : h)), action: "updated", highlight: updated };
  }
  const item: Highlight = {
    id: newId,
    versionId: target.versionId,
    bookFile: target.bookFile,
    chapter: target.chapter,
    verse: target.verse,
    scope: "phrase",
    start: target.start,
    end: target.end,
    color: target.color,
    text: target.text,
    ref: target.ref,
    createdAt: now,
    updatedAt: now,
  };
  if (target.segmentId) item.segmentId = target.segmentId;
  if (target.note) item.note = target.note;
  return { list: [...list, item], action: "added", highlight: item };
}

export function filterHighlights(
  list: readonly Highlight[],
  filters: { color?: HighlightColor | "all"; versionId?: string | "all" }
): Highlight[] {
  const color = filters.color && filters.color !== "all" ? filters.color : null;
  const versionId = filters.versionId && filters.versionId !== "all" ? filters.versionId : null;
  return list.filter((h) => (!color || h.color === color) && (!versionId || h.versionId === versionId));
}

export function sortHighlights(list: readonly Highlight[], sort: "recent" | "ref"): Highlight[] {
  const copy = list.slice();
  if (sort === "recent") {
    copy.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || (b.createdAt || "").localeCompare(a.createdAt || ""));
  } else {
    copy.sort(
      (a, b) =>
        a.bookFile.localeCompare(b.bookFile) ||
        a.chapter - b.chapter ||
        a.verse - b.verse ||
        (a.start ?? 0) - (b.start ?? 0) ||
        a.scope.localeCompare(b.scope)
    );
  }
  return copy;
}

export type ActionDraftCheck = { ok: true } | { ok: false; error: string };

/** Valida el borrador de una acción personalizada. */
export function validateActionDraft(draft: { name?: unknown; template?: unknown }): ActionDraftCheck {
  const name = typeof draft?.name === "string" ? draft.name.trim() : "";
  const template = typeof draft?.template === "string" ? draft.template.trim() : "";
  if (!name) return { ok: false, error: "Escribe un nombre para la acción." };
  if (!template) return { ok: false, error: "Escribe una plantilla para la acción." };
  return { ok: true };
}
