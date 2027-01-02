/**
 * Portapapeles de bloques completos de Notebooks (en memoria, por sesión).
 * Copiar guarda una instantánea profunda del bloque; al pegar se clona con
 * identificadores nuevos (incluidas las tareas del checklist) para conservar
 * tipo, contenido y formato sin compartir referencias.
 */
import type { NotebookBlock } from "../../core/notebooks/types.ts";

let copied: NotebookBlock | null = null;

export function copyBlockToClipboard(block: NotebookBlock): void {
  copied = JSON.parse(JSON.stringify(block)) as NotebookBlock;
}

export function getBlockClipboard(): NotebookBlock | null {
  return copied ? (JSON.parse(JSON.stringify(copied)) as NotebookBlock) : null;
}

export function hasBlockClipboard(): boolean {
  return copied !== null;
}
