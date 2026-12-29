import { scheduleVerseNoteSave, type VerseNoteContext } from "./vault/store.ts";

export interface ToolDef {
  id: string;
  label: string;
}

export function escapeHtml(str: string): string {
  const div = document.createElement("div");
  div.appendChild(document.createTextNode(str));
  return div.innerHTML;
}

/** Guarda la nota de un versículo (debounce ~400 ms + diario síncrono). */
export function saveNote(segmentId: string, note: string, ctx?: VerseNoteContext): void {
  scheduleVerseNoteSave(segmentId, note, ctx);
}

const TOOLS: ToolDef[] = [
  { id: "comentarios", label: "Comentarios" },
  { id: "interlineal", label: "Interlineal" },
  { id: "nota-verso", label: "Nota" },
  { id: "comparar", label: "Comparar versiones" },
  { id: "strong", label: "Strong" },
];

export function toolById(id: string): ToolDef | undefined {
  return TOOLS.find((t) => t.id === id);
}
