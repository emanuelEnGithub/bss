import type { Segment } from "./types";
import { getVerseNoteText, scheduleVerseNoteSave, type VerseNoteContext } from "./vault/store.ts";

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

/** Texto de la nota de un versículo (IndexedDB, ids canónicos verse:<clave>[@versión]). */
export function getNote(segmentId: string): string {
  return getVerseNoteText(segmentId);
}

/** Guarda la nota de un versículo (debounce ~400 ms + diario síncrono). */
export function saveNote(segmentId: string, note: string, ctx?: VerseNoteContext): void {
  scheduleVerseNoteSave(segmentId, note, ctx);
}

const MENU_TOOL_IDS = ["nota-verso", "similares", "comparar", "strong"];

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
    id: "nota-verso",
    label: "Nota",
    type: "sheet",
    render: (segmentId) =>
      `<textarea class="note-input" data-segment-id="${segmentId}" placeholder="Escribe una nota...">${escapeHtml(
        getNote(segmentId)
      )}</textarea>
      <div class="note-tool-actions">
        <button type="button" class="m3-btn btn-tonal" data-open-vault-note="${escapeHtml(segmentId)}">Abrir en Notas</button>
      </div>`,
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
