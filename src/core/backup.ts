/**
 * Copia de seguridad y restauración completa de BSS (JSON versionado).
 *
 * Lógica pura (sin DOM ni IndexedDB): serializar, validar y planificar la
 * restauración en dos modos:
 *   - `merge`: añade lo que falta y actualiza un registro existente solo si
 *     ambos tienen `updatedAt` y el de la copia es más reciente; el resto se
 *     conserva.
 *   - `replace`: sustituye el contenido de cada almacén por el de la copia y
 *     elimina las claves que no estén en ella.
 *
 * Formato del archivo:
 *   { format: "bss-backup", version: 1, exportedAt, data: { ...10 almacenes, preferences } }
 */
import {
  PREF_KEYS,
  normalizePrefValue,
  type PreferencesShape,
} from "./preferences.ts";

export const BACKUP_FORMAT = "bss-backup";
export const BACKUP_VERSION = 1;

export const BACKUP_STORES = [
  "notes",
  "note_links",
  "note_tags",
  "highlights",
  "word_notes",
  "reading_plans",
  "reading_plan_items",
  "reading_sessions",
  "reading_daily_stats",
  "chapter_marks",
] as const;

export type BackupStoreName = (typeof BACKUP_STORES)[number];

export type BackupRecord = Record<string, unknown>;

export const BACKUP_STORE_KEYS: Record<BackupStoreName, string> = {
  notes: "id",
  note_links: "id",
  note_tags: "tag",
  highlights: "key",
  word_notes: "id",
  reading_plans: "id",
  reading_plan_items: "id",
  reading_sessions: "id",
  reading_daily_stats: "date",
  chapter_marks: "key",
};

export const BACKUP_STORE_LABELS: Record<BackupStoreName, string> = {
  notes: "Notas",
  note_links: "Enlaces de notas",
  note_tags: "Etiquetas de notas",
  highlights: "Resaltados",
  word_notes: "Notas de palabra",
  reading_plans: "Planes de lectura",
  reading_plan_items: "Lecturas de plan",
  reading_sessions: "Sesiones de lectura",
  reading_daily_stats: "Estadísticas diarias",
  chapter_marks: "Marcas de capítulo",
};

/**
 * Almacenes propios de Notebooks. Se añadieron después del formato v1 y se
 * incluyen como sección opcional del bloque `data` para que las copias
 * antiguas (sin estas claves) sigan siendo válidas y las nuevas no pierdan
 * cuadernos ni carpetas.
 */
export const BACKUP_NOTEBOOK_STORES = ["notebooks", "notebook_folders"] as const;

export type BackupNotebookStoreName = (typeof BACKUP_NOTEBOOK_STORES)[number];

export const BACKUP_NOTEBOOK_STORE_KEYS: Record<BackupNotebookStoreName, string> = {
  notebooks: "id",
  notebook_folders: "id",
};

export const BACKUP_NOTEBOOK_STORE_LABELS: Record<BackupNotebookStoreName, string> = {
  notebooks: "Cuadernos",
  notebook_folders: "Carpetas de Notebooks",
};

export type BackupStores = { [K in BackupStoreName]: BackupRecord[] };
export type BackupNotebookStores = { [K in BackupNotebookStoreName]: BackupRecord[] };
export type BackupCurrent = BackupStores & Partial<BackupNotebookStores>;
export type BackupDataInput = BackupStores & Partial<BackupNotebookStores> & { preferences: PreferencesShape };

export type BackupData = BackupStores & BackupNotebookStores & { preferences: PreferencesShape };

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  data: BackupData;
}

export type RestoreMode = "merge" | "replace";

export type BackupParseResult =
  | { ok: true; backup: BackupFile }
  | { ok: false; error: string };

export interface BackupPreviewRow {
  store: BackupStoreName;
  label: string;
  backupCount: number;
  currentCount: number;
}

export interface BackupNotebookPreviewRow {
  store: BackupNotebookStoreName;
  label: string;
  backupCount: number;
  currentCount: number;
}

export interface StoreRestorePlan {
  put: BackupRecord[];
  remove: string[];
}

export interface RestoreSummary {
  added: number;
  updated: number;
  kept: number;
  removed: number;
}

export interface RestorePlan {
  mode: RestoreMode;
  stores: { [K in BackupStoreName]: StoreRestorePlan };
  notebooks: StoreRestorePlan;
  notebook_folders: StoreRestorePlan;
  preferences: Partial<PreferencesShape>;
  resetPreferences: boolean;
  summary: RestoreSummary;
}

/** Clave de un registro dentro de su almacén ("" si no tiene clave válida). */
export function backupRecordKey(store: BackupStoreName, record: BackupRecord): string {
  const raw = record[BACKUP_STORE_KEYS[store]];
  return typeof raw === "string" ? raw : "";
}

function timestampOf(record: BackupRecord): number | null {
  const raw = record.updatedAt;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isPlainObject(value: unknown): value is BackupRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeBackupPreferences(raw: unknown): PreferencesShape | null {
  if (!isPlainObject(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const key of PREF_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      out[key] = normalizePrefValue(key, raw[key]);
    }
  }
  return out as unknown as PreferencesShape;
}

function normalizeStoreRecords(
  store: BackupStoreName,
  raw: unknown
): { ok: true; records: BackupRecord[] } | { ok: false; error: string } {
  const label = BACKUP_STORE_LABELS[store];
  if (raw === undefined) return { ok: false, error: `La copia no incluye el almacén «${label}» (${store}).` };
  if (!Array.isArray(raw)) return { ok: false, error: `El almacén «${label}» (${store}) no es una lista.` };
  const keyField = BACKUP_STORE_KEYS[store];
  const byKey = new Map<string, BackupRecord>();
  for (let i = 0; i < raw.length; i++) {
    const item: unknown = raw[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `Registro inválido en «${label}» (${store}[${i}]): debe ser un objeto.` };
    }
    const key = backupRecordKey(store, item);
    if (!key) {
      return {
        ok: false,
        error: `Registro inválido en «${label}» (${store}[${i}]): falta el campo clave «${keyField}».`,
      };
    }
    byKey.set(key, item);
  }
  return { ok: true, records: [...byKey.values()] };
}

function notebookRecordKey(store: BackupNotebookStoreName, record: BackupRecord): string {
  const raw = record[BACKUP_NOTEBOOK_STORE_KEYS[store]];
  return typeof raw === "string" ? raw : "";
}

/** Valida la sección opcional de Notebooks (ausente en copias antiguas = vacía). */
function normalizeNotebookRecords(
  store: BackupNotebookStoreName,
  raw: unknown
): { ok: true; records: BackupRecord[] } | { ok: false; error: string } {
  const label = BACKUP_NOTEBOOK_STORE_LABELS[store];
  if (raw === undefined) return { ok: true, records: [] };
  if (!Array.isArray(raw)) return { ok: false, error: `El almacén «${label}» (${store}) no es una lista.` };
  const keyField = BACKUP_NOTEBOOK_STORE_KEYS[store];
  const byKey = new Map<string, BackupRecord>();
  for (let i = 0; i < raw.length; i++) {
    const item: unknown = raw[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `Registro inválido en «${label}» (${store}[${i}]): debe ser un objeto.` };
    }
    const key = notebookRecordKey(store, item);
    if (!key) {
      return {
        ok: false,
        error: `Registro inválido en «${label}» (${store}[${i}]): falta el campo clave «${keyField}».`,
      };
    }
    byKey.set(key, item);
  }
  return { ok: true, records: [...byKey.values()] };
}

/** Valida la forma y la versión de una copia ya parseada. */
export function validateBackup(raw: unknown): BackupParseResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "El archivo no contiene un objeto de copia de seguridad válido." };
  }
  if (raw.format !== BACKUP_FORMAT) {
    return { ok: false, error: "El archivo no es una copia de seguridad de BSS (falta format: bss-backup)." };
  }
  if (raw.version !== BACKUP_VERSION) {
    return {
      ok: false,
      error: `Versión de copia no compatible: ${String(raw.version)}. Esta app admite la versión ${BACKUP_VERSION}.`,
    };
  }
  const exportedAt = typeof raw.exportedAt === "string" ? raw.exportedAt : "";
  if (!isPlainObject(raw.data)) {
    return { ok: false, error: "La copia no incluye el bloque de datos." };
  }
  const dataRaw = raw.data;
  const stores = {} as BackupStores;
  for (const store of BACKUP_STORES) {
    const result = normalizeStoreRecords(store, dataRaw[store]);
    if (!result.ok) return result;
    stores[store] = result.records;
  }
  const notebookStores = {} as BackupNotebookStores;
  for (const store of BACKUP_NOTEBOOK_STORES) {
    const result = normalizeNotebookRecords(store, dataRaw[store]);
    if (!result.ok) return result;
    notebookStores[store] = result.records;
  }
  const prefs = sanitizeBackupPreferences(dataRaw.preferences);
  if (!prefs) {
    return { ok: false, error: "La copia no incluye preferencias válidas." };
  }
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt,
      data: { ...stores, ...notebookStores, preferences: prefs },
    },
  };
}

/** Parsea y valida el texto JSON de un archivo de copia. */
export function parseBackupText(raw: string): BackupParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "El archivo no contiene un JSON válido." };
  }
  return validateBackup(parsed);
}

/** Construye el objeto de copia versionado a partir de los almacenes y las preferencias. */
export function createBackup(data: BackupDataInput, exportedAt: string = new Date().toISOString()): BackupFile {
  const stores = {} as BackupStores;
  for (const store of BACKUP_STORES) {
    stores[store] = data[store].map((record) => ({ ...record }));
  }
  const notebookStores = {} as BackupNotebookStores;
  for (const store of BACKUP_NOTEBOOK_STORES) {
    notebookStores[store] = (data[store] || []).map((record) => ({ ...record }));
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    data: { ...stores, ...notebookStores, preferences: { ...data.preferences } },
  };
}

/** Serializa la copia como JSON legible (2 espacios). */
export function serializeBackup(data: BackupDataInput, exportedAt: string = new Date().toISOString()): string {
  return JSON.stringify(createBackup(data, exportedAt), null, 2);
}

export function backupTotalRecords(backup: BackupFile): number {
  let total = 0;
  for (const store of BACKUP_STORES) total += backup.data[store].length;
  for (const store of BACKUP_NOTEBOOK_STORES) total += backup.data[store].length;
  return total;
}

/** Recuentos por almacén para la vista previa de restauración. */
export function previewBackup(backup: BackupFile, current: BackupStores): BackupPreviewRow[] {
  return BACKUP_STORES.map((store) => ({
    store,
    label: BACKUP_STORE_LABELS[store],
    backupCount: backup.data[store].length,
    currentCount: current[store].length,
  }));
}

/** Recuentos de los almacenes de Notebooks para la vista previa de restauración. */
export function previewNotebookBackup(
  backup: BackupFile,
  current: Partial<BackupNotebookStores>
): BackupNotebookPreviewRow[] {
  return BACKUP_NOTEBOOK_STORES.map((store) => ({
    store,
    label: BACKUP_NOTEBOOK_STORE_LABELS[store],
    backupCount: backup.data[store].length,
    currentCount: (current[store] || []).length,
  }));
}

/** Calcula los cambios exactos que aplica una restauración sin tocar el almacenamiento. */
function planMergedNoteLinks(backup: BackupFile, current: BackupStores, summary: RestoreSummary): StoreRestorePlan {
  const currentNotes = new Map<string, BackupRecord>();
  for (const note of current.notes) {
    const key = backupRecordKey("notes", note);
    if (key) currentNotes.set(key, note);
  }
  const backupNotes = new Map<string, BackupRecord>();
  for (const note of backup.data.notes) {
    const key = backupRecordKey("notes", note);
    if (key) backupNotes.set(key, note);
  }
  const backupWins = new Set<string>();
  for (const [id, incoming] of backupNotes) {
    const existing = currentNotes.get(id);
    if (!existing) {
      backupWins.add(id);
      continue;
    }
    const incomingTs = timestampOf(incoming);
    const existingTs = timestampOf(existing);
    if (incomingTs !== null && existingTs !== null && incomingTs > existingTs) backupWins.add(id);
  }
  const groupLinks = (links: BackupRecord[]): Map<string, BackupRecord[]> => {
    const map = new Map<string, BackupRecord[]>();
    for (const link of links) {
      const sourceId = typeof link.sourceId === "string" ? link.sourceId : "";
      if (!sourceId) continue;
      const list = map.get(sourceId) || [];
      list.push(link);
      map.set(sourceId, list);
    }
    return map;
  };
  const currentLinks = groupLinks(current.note_links);
  const backupLinks = groupLinks(backup.data.note_links);
  const put: BackupRecord[] = [];
  const remove: string[] = [];
  for (const sourceId of backupWins) {
    const desired = backupLinks.get(sourceId) || [];
    const desiredKeys = new Set(desired.map((link) => backupRecordKey("note_links", link)));
    for (const link of currentLinks.get(sourceId) || []) {
      const key = backupRecordKey("note_links", link);
      if (key && !desiredKeys.has(key)) remove.push(key);
    }
    for (const link of desired) {
      if (backupRecordKey("note_links", link)) put.push(link);
    }
  }
  const currentKeys = new Set<string>();
  for (const link of current.note_links) {
    const key = backupRecordKey("note_links", link);
    if (key) currentKeys.add(key);
  }
  const putKeys = new Set<string>();
  for (const link of put) {
    const key = backupRecordKey("note_links", link);
    putKeys.add(key);
    if (currentKeys.has(key)) summary.updated += 1;
    else summary.added += 1;
  }
  summary.removed += remove.length;
  for (const key of currentKeys) {
    if (!putKeys.has(key) && !remove.includes(key)) summary.kept += 1;
  }
  return { put, remove };
}

function planNotebookStore(
  backupRecords: BackupRecord[],
  currentRecords: BackupRecord[],
  keyOf: (record: BackupRecord) => string,
  mode: RestoreMode,
  summary: RestoreSummary
): StoreRestorePlan {
  const currentByKey = new Map<string, BackupRecord>();
  for (const record of currentRecords) {
    const key = keyOf(record);
    if (key) currentByKey.set(key, record);
  }
  const put: BackupRecord[] = [];
  const remove: string[] = [];
  if (mode === "replace") {
    const backupKeys = new Set<string>();
    for (const record of backupRecords) {
      const key = keyOf(record);
      if (!key) continue;
      backupKeys.add(key);
      put.push(record);
      if (currentByKey.has(key)) summary.updated += 1;
      else summary.added += 1;
    }
    for (const key of currentByKey.keys()) {
      if (!backupKeys.has(key)) {
        remove.push(key);
        summary.removed += 1;
      }
    }
  } else {
    for (const record of backupRecords) {
      const key = keyOf(record);
      if (!key) continue;
      const existing = currentByKey.get(key);
      if (!existing) {
        put.push(record);
        summary.added += 1;
        continue;
      }
      const incomingTs = timestampOf(record);
      const existingTs = timestampOf(existing);
      if (incomingTs !== null && existingTs !== null && incomingTs > existingTs) {
        put.push(record);
        summary.updated += 1;
      } else {
        summary.kept += 1;
      }
    }
  }
  return { put, remove };
}

export function planRestore(
  backup: BackupFile,
  current: BackupCurrent,
  _currentPreferences: PreferencesShape,
  mode: RestoreMode
): RestorePlan {
  const stores = {} as { [K in BackupStoreName]: StoreRestorePlan };
  const summary: RestoreSummary = { added: 0, updated: 0, kept: 0, removed: 0 };

  for (const store of BACKUP_STORES) {
    if (mode === "merge" && store === "note_links") continue;
    const currentByKey = new Map<string, BackupRecord>();
    for (const record of current[store]) {
      const key = backupRecordKey(store, record);
      if (key) currentByKey.set(key, record);
    }
    const put: BackupRecord[] = [];
    const remove: string[] = [];

    if (mode === "replace") {
      const backupKeys = new Set<string>();
      for (const record of backup.data[store]) {
        const key = backupRecordKey(store, record);
        backupKeys.add(key);
        put.push(record);
        if (currentByKey.has(key)) summary.updated += 1;
        else summary.added += 1;
      }
      for (const key of currentByKey.keys()) {
        if (!backupKeys.has(key)) {
          remove.push(key);
          summary.removed += 1;
        }
      }
    } else {
      for (const record of backup.data[store]) {
        const key = backupRecordKey(store, record);
        const existing = currentByKey.get(key);
        if (!existing) {
          put.push(record);
          summary.added += 1;
          continue;
        }
        const incomingTs = timestampOf(record);
        const existingTs = timestampOf(existing);
        if (incomingTs !== null && existingTs !== null && incomingTs > existingTs) {
          put.push(record);
          summary.updated += 1;
        } else {
          summary.kept += 1;
        }
      }
    }

    stores[store] = { put, remove };
  }
  if (mode === "merge") {
    stores.note_links = planMergedNoteLinks(backup, current, summary);
  }

  const notebooksPlan = planNotebookStore(
    backup.data.notebooks || [],
    current.notebooks || [],
    (record) => notebookRecordKey("notebooks", record),
    mode,
    summary
  );
  const foldersPlan = planNotebookStore(
    backup.data.notebook_folders || [],
    current.notebook_folders || [],
    (record) => notebookRecordKey("notebook_folders", record),
    mode,
    summary
  );

  const preferences: Partial<PreferencesShape> = { ...backup.data.preferences };
  return {
    mode,
    stores,
    notebooks: notebooksPlan,
    notebook_folders: foldersPlan,
    preferences,
    resetPreferences: mode === "replace",
    summary,
  };
}
