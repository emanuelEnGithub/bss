import type { Segment } from "./types";

const NOTES_KEY = "study-suite-notes";

export interface ToolDef {
  id: string;
  label: string;
  type: "inline" | "sheet";
  render: (segmentId: string) => string;
}

export function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

export function getNote(segmentId: string): string {
  try {
    const notes = JSON.parse(localStorage.getItem(NOTES_KEY) || "{}");
    return typeof notes[segmentId] === "string" ? notes[segmentId] : "";
  } catch {
    return "";
  }
}

export function saveNote(segmentId: string, note: string): void {
  try {
    const notes = JSON.parse(localStorage.getItem(NOTES_KEY) || "{}");
    notes[segmentId] = note;
    localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  } catch {}
}

const MENU_TOOL_IDS = ["notas", "diccionario", "similares", "comparar", "strong"];

const TOOLS: ToolDef[] = [
  {
    id: "comentarios",
    label: "Comentarios",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Este módulo se conectará a comentarios SWORD para el versículo ${escapeHtml(
        segmentId
      )}.</p>`,
  },
  {
    id: "interlineal",
    label: "Interlineal",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Tokens e interlineal pendientes de cargar para ${escapeHtml(
        segmentId
      )}.</p>`,
  },
  {
    id: "notas",
    label: "Notas",
    type: "sheet",
    render: (segmentId) =>
      `<textarea class="note-input" data-segment-id="${segmentId}" placeholder="Escribe una nota...">${escapeHtml(
        getNote(segmentId)
      )}</textarea>`,
  },
  {
    id: "diccionario",
    label: "Diccionario",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Diccionario pendiente de cargar para ${escapeHtml(
        segmentId
      )}.</p>`,
  },
  {
    id: "similares",
    label: "Versículos similares",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Versículos similares pendientes para ${escapeHtml(
        segmentId
      )}.</p>`,
  },
  {
    id: "comparar",
    label: "Comparar versiones",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Usa la herramienta Comparador de versiones para ${escapeHtml(
        segmentId
      )}.</p>`,
  },
  {
    id: "strong",
    label: "Strong",
    type: "sheet",
    render: (segmentId) =>
      `<p class="sheet-placeholder">Índice Strong pendiente para ${escapeHtml(
        segmentId
      )}.</p>`,
  },
];

export { TOOLS, MENU_TOOL_IDS };

export function toolById(id: string): ToolDef | undefined {
  return TOOLS.find((t) => t.id === id);
}

export function renderMenu(segmentId: string): string {
  const items = MENU_TOOL_IDS
    .map((id) => {
      const t = toolById(id)!;
      return `<button class="sheet-tool-btn" data-tool="${t.id}" data-segment-id="${segmentId}">${escapeHtml(
        t.label
      )}</button>`;
    })
    .join("");
  return `<div class="sheet-tool-list">${items}</div>`;
}
