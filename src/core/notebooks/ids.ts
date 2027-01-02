/**
 * Identificadores únicos para Notebooks (cuadernos, carpetas y bloques).
 * Usa crypto.randomUUID cuando está disponible y cae a un contador local.
 */
let fallbackSeq = 0;

export function newId(prefix: string): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) {
    try {
      return `${prefix}_${c.randomUUID()}`;
    } catch {
      /* sigue con el respaldo */
    }
  }
  fallbackSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackSeq.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function newBlockId(): string {
  return newId("blk");
}

export function newNotebookId(): string {
  return newId("nb");
}

export function newFolderId(): string {
  return newId("fold");
}
