/**
 * Persistencia de Notebooks: cuadernos (documentos por bloques) y carpetas.
 *
 * Capas:
 *  - memoria (lectura síncrona para la UI),
 *  - IndexedDB (`notebooks`, `notebook_folders`) con confirmación real de escritura,
 *  - diario síncrono en localStorage para no perder cambios si la app se cierra
 *    antes de que termine el guardado automático.
 *
 * Los cuadernos y carpetas tienen identificadores únicos (`nb_…`, `fold_…`).
 */
import {
  NB_STORE_FOLDERS,
  NB_STORE_NOTEBOOKS,
  nbDelete,
  nbGetAll,
  nbPutChecked,
} from "./db.ts";
import { normalizeQuery } from "../search/text.ts";
import {
  cloneBlocks,
  cloneNotebook,
  createBlock,
  newBlockId,
  normalizeFolder,
  normalizeNotebook,
  normalizeTone,
  notebookDisplayTitle,
  notebookSearchText,
  setNotebookTitle,
  syncNotebookTitle,
} from "./blocks.ts";
import { newFolderId, newId, newNotebookId } from "./ids.ts";
import type {
  NotebookBlock,
  NotebookDoc,
  NotebookFolder,
  NotebookSaveResult,
  NotebookSaveState,
} from "./types.ts";

const JOURNAL_KEY = "bbs-notebooks-journal";
const SAVE_DEBOUNCE_MS = 500;

interface JournalData {
  notebooks: Record<string, NotebookDoc>;
  folders: Record<string, NotebookFolder>;
}

const notebooks = new Map<string, NotebookDoc>();
const folders = new Map<string, NotebookFolder>();
const pendingNotebookTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingFolderTimers = new Map<string, ReturnType<typeof setTimeout>>();
const dirtyNotebooks = new Set<string>();
const dirtyFolders = new Set<string>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let saveState: NotebookSaveState = { state: "idle" };
let journalFailed = false;

const changeListeners = new Set<() => void>();
const saveListeners = new Set<(state: NotebookSaveState) => void>();

function nowIso(): string {
  return new Date().toISOString();
}

function getStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/* ---------- Diario síncrono ---------- */

function readJournal(): JournalData {
  const ls = getStorage();
  if (!ls) return { notebooks: {}, folders: {} };
  try {
    const raw = ls.getItem(JOURNAL_KEY);
    if (!raw) return { notebooks: {}, folders: {} };
    const data = JSON.parse(raw) as Partial<JournalData> | null;
    return {
      notebooks: data && typeof data.notebooks === "object" && data.notebooks ? data.notebooks : {},
      folders: data && typeof data.folders === "object" && data.folders ? data.folders : {},
    };
  } catch {
    return { notebooks: {}, folders: {} };
  }
}

function writeJournal(data: JournalData): boolean {
  const ls = getStorage();
  if (!ls) return false;
  try {
    const empty = Object.keys(data.notebooks).length === 0 && Object.keys(data.folders).length === 0;
    if (empty) ls.removeItem(JOURNAL_KEY);
    else ls.setItem(JOURNAL_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

function writeJournalNotebook(doc: NotebookDoc): void {
  const data = readJournal();
  data.notebooks[doc.id] = doc;
  journalFailed = !writeJournal(data);
}

function removeJournalNotebook(id: string, upTo?: string): void {
  const data = readJournal();
  const entry = data.notebooks[id];
  if (!entry) return;
  if (upTo && String(entry.updatedAt || "") > upTo) return;
  delete data.notebooks[id];
  writeJournal(data);
}

function writeJournalFolder(folder: NotebookFolder): void {
  const data = readJournal();
  data.folders[folder.id] = folder;
  journalFailed = !writeJournal(data);
}

function removeJournalFolder(id: string, upTo?: string): void {
  const data = readJournal();
  const entry = data.folders[id];
  if (!entry) return;
  if (upTo && String(entry.updatedAt || "") > upTo) return;
  delete data.folders[id];
  writeJournal(data);
}

/* ---------- Estado de guardado y suscripciones ---------- */

function setSaveState(next: NotebookSaveState): void {
  saveState = next;
  for (const listener of saveListeners) {
    try {
      listener(saveState);
    } catch {
      /* un oyente roto no bloquea el guardado */
    }
  }
}

export function getNotebookSaveState(): NotebookSaveState {
  return saveState;
}

export function subscribeNotebookSave(listener: (state: NotebookSaveState) => void): () => void {
  saveListeners.add(listener);
  return () => saveListeners.delete(listener);
}

export function subscribeNotebooks(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function notifyChanged(): void {
  for (const listener of changeListeners) {
    try {
      listener();
    } catch {
      /* ignora oyentes rotos */
    }
  }
}

/* ---------- Carga ---------- */

export function ensureNotebooksLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const [storedNotebooks, storedFolders] = await Promise.all([
        nbGetAll<NotebookDoc>(NB_STORE_NOTEBOOKS),
        nbGetAll<NotebookFolder>(NB_STORE_FOLDERS),
      ]);
      for (const raw of storedNotebooks) {
        const doc = normalizeNotebook(raw);
        if (doc) notebooks.set(doc.id, doc);
      }
      for (const raw of storedFolders) {
        const folder = normalizeFolder(raw);
        if (folder) folders.set(folder.id, folder);
      }
      const journal = readJournal();
      const recovered: NotebookDoc[] = [];
      for (const raw of Object.values(journal.notebooks)) {
        const doc = normalizeNotebook(raw);
        if (!doc) continue;
        const stored = notebooks.get(doc.id);
        if (!stored || String(doc.updatedAt || "") > String(stored.updatedAt || "")) {
          notebooks.set(doc.id, doc);
          recovered.push(doc);
        }
      }
      for (const doc of recovered) {
        const res = await nbPutChecked(NB_STORE_NOTEBOOKS, doc);
        if (res.ok) removeJournalNotebook(doc.id, doc.updatedAt);
      }
      const recoveredFolders: NotebookFolder[] = [];
      for (const raw of Object.values(journal.folders)) {
        const folder = normalizeFolder(raw);
        if (!folder) continue;
        const stored = folders.get(folder.id);
        if (!stored || String(folder.updatedAt || "") > String(stored.updatedAt || "")) {
          folders.set(folder.id, folder);
          recoveredFolders.push(folder);
        }
      }
      for (const folder of recoveredFolders) {
        const res = await nbPutChecked(NB_STORE_FOLDERS, folder);
        if (res.ok) removeJournalFolder(folder.id, folder.updatedAt);
      }
    } catch {
      /* Sin IndexedDB ni localStorage: Notebooks sigue en memoria. */
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isNotebooksLoaded(): boolean {
  return loaded;
}

/** Relee los almacenes desde IndexedDB descartando caché, diario y pendientes. */
export async function reloadNotebooks(): Promise<void> {
  if (loadPromise) {
    try {
      await loadPromise;
    } catch {
      /* ignora */
    }
  }
  for (const timer of pendingNotebookTimers.values()) clearTimeout(timer);
  for (const timer of pendingFolderTimers.values()) clearTimeout(timer);
  pendingNotebookTimers.clear();
  pendingFolderTimers.clear();
  dirtyNotebooks.clear();
  dirtyFolders.clear();
  const ls = getStorage();
  try {
    ls?.removeItem(JOURNAL_KEY);
  } catch {
    /* ignora */
  }
  notebooks.clear();
  folders.clear();
  loaded = false;
  loadPromise = null;
  saveState = { state: "idle" };
  await ensureNotebooksLoaded();
}

/* ---------- Guardado ---------- */

function refreshIdleState(): void {
  if (dirtyNotebooks.size > 0 || dirtyFolders.size > 0) return;
  if (pendingNotebookTimers.size > 0 || pendingFolderTimers.size > 0) return;
  if (saveState.state === "saving") setSaveState({ state: "saved", at: nowIso() });
}

async function persistNotebook(doc: NotebookDoc): Promise<NotebookSaveResult> {
  writeJournalNotebook(doc);
  const res = await nbPutChecked(NB_STORE_NOTEBOOKS, doc);
  if (res.ok) {
    removeJournalNotebook(doc.id, doc.updatedAt);
    if (dirtyNotebooks.has(doc.id) && notebooks.get(doc.id)?.updatedAt === doc.updatedAt) {
      dirtyNotebooks.delete(doc.id);
    }
    if (dirtyNotebooks.size === 0 && dirtyFolders.size === 0) {
      setSaveState({ state: "saved", at: nowIso() });
    }
    return { ok: true };
  }
  const base = res.error || "No se pudo guardar el cuaderno.";
  const error = journalFailed ? `${base} Tampoco se pudo escribir la copia local.` : base;
  setSaveState({ state: "error", message: error, at: nowIso() });
  return { ok: false, error };
}

async function persistFolder(folder: NotebookFolder): Promise<NotebookSaveResult> {
  writeJournalFolder(folder);
  const res = await nbPutChecked(NB_STORE_FOLDERS, folder);
  if (res.ok) {
    removeJournalFolder(folder.id, folder.updatedAt);
    if (dirtyFolders.has(folder.id) && folders.get(folder.id)?.updatedAt === folder.updatedAt) {
      dirtyFolders.delete(folder.id);
    }
    if (dirtyNotebooks.size === 0 && dirtyFolders.size === 0) {
      setSaveState({ state: "saved", at: nowIso() });
    }
    return { ok: true };
  }
  const base = res.error || "No se pudo guardar la carpeta.";
  const error = journalFailed ? `${base} Tampoco se pudo escribir la copia local.` : base;
  setSaveState({ state: "error", message: error, at: nowIso() });
  return { ok: false, error };
}

function normalizeDocForSave(doc: NotebookDoc): NotebookDoc {
  syncNotebookTitle(doc);
  const normalized = normalizeNotebook({ ...doc, updatedAt: nowIso() });
  if (normalized) return normalized;
  return {
    ...cloneNotebook(doc),
    schemaVersion: 1,
    updatedAt: nowIso(),
  };
}

/** Guarda un cuaderno de inmediato y devuelve el resultado real de la escritura. */
export async function saveNotebookNow(doc: NotebookDoc): Promise<NotebookSaveResult> {
  const id = doc.id;
  const pending = pendingNotebookTimers.get(id);
  if (pending) {
    clearTimeout(pending);
    pendingNotebookTimers.delete(id);
  }
  const next = normalizeDocForSave(doc);
  notebooks.set(id, next);
  dirtyNotebooks.add(id);
  setSaveState({ state: "saving", at: nowIso() });
  return persistNotebook(next);
}

/**
 * Actualiza el cuaderno en memoria y en el diario al instante, y programa la
 * escritura en IndexedDB con debounce (~500 ms). Devuelve la copia guardada.
 */
export function scheduleNotebookSave(doc: NotebookDoc): NotebookDoc {
  const id = doc.id;
  const next = normalizeDocForSave(doc);
  notebooks.set(id, next);
  dirtyNotebooks.add(id);
  writeJournalNotebook(next);
  const prevTimer = pendingNotebookTimers.get(id);
  if (prevTimer) clearTimeout(prevTimer);
  const timer = setTimeout(() => {
    pendingNotebookTimers.delete(id);
    const latest = notebooks.get(id);
    if (latest) void persistNotebook(latest);
  }, SAVE_DEBOUNCE_MS);
  pendingNotebookTimers.set(id, timer);
  setSaveState({ state: "saving", at: nowIso() });
  return next;
}

/** Guarda de inmediato todas las carpetas y cuadernos pendientes. */
export async function flushNotebooks(): Promise<NotebookSaveResult[]> {
  const results: NotebookSaveResult[] = [];
  const notebookIds = new Set<string>([...dirtyNotebooks, ...pendingNotebookTimers.keys()]);
  for (const [id, timer] of pendingNotebookTimers) {
    clearTimeout(timer);
    pendingNotebookTimers.delete(id);
    notebookIds.add(id);
  }
  for (const id of notebookIds) {
    const doc = notebooks.get(id);
    if (!doc) {
      dirtyNotebooks.delete(id);
      continue;
    }
    const res = await persistNotebook(doc);
    results.push(res);
  }
  const folderIds = new Set<string>([...dirtyFolders, ...pendingFolderTimers.keys()]);
  for (const [id, timer] of pendingFolderTimers) {
    clearTimeout(timer);
    pendingFolderTimers.delete(id);
    folderIds.add(id);
  }
  for (const id of folderIds) {
    const folder = folders.get(id);
    if (!folder) {
      dirtyFolders.delete(id);
      continue;
    }
    const res = await persistFolder(folder);
    results.push(res);
  }
  refreshIdleState();
  return results;
}

export function hasPendingNotebookSaves(): boolean {
  return dirtyNotebooks.size > 0 || dirtyFolders.size > 0 || pendingNotebookTimers.size > 0 || pendingFolderTimers.size > 0;
}

/* ---------- Cuadernos: CRUD ---------- */

export interface CreateNotebookInput {
  title?: string;
  description?: string;
  folderId?: string | null;
  blocks?: NotebookBlock[];
  cover?: string;
}

export function createNotebook(init: CreateNotebookInput = {}): NotebookDoc {
  const id = newNotebookId();
  const now = nowIso();
  const title = String(init.title ?? "").trim();
  const blocks: NotebookBlock[] = init.blocks
    ? cloneBlocks(init.blocks)
    : [createBlock("title", { text: title }), createBlock("richText")];
  const doc: NotebookDoc = {
    id,
    schemaVersion: 1,
    title,
    description: String(init.description ?? ""),
    folderId: init.folderId || null,
    blocks,
    cover: normalizeTone(init.cover, id),
    createdAt: now,
    updatedAt: now,
  };
  notebooks.set(id, doc);
  scheduleNotebookSave(doc);
  notifyChanged();
  return cloneNotebook(notebooks.get(id) || doc);
}

export function listNotebooks(): NotebookDoc[] {
  return [...notebooks.values()]
    .map((doc) => cloneNotebook(doc))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export function getNotebook(id: string): NotebookDoc | undefined {
  const doc = notebooks.get(id);
  return doc ? cloneNotebook(doc) : undefined;
}

export function updateNotebookMeta(
  id: string,
  patch: { title?: string; description?: string; folderId?: string | null; cover?: string }
): NotebookDoc | null {
  const doc = notebooks.get(id);
  if (!doc) return null;
  const next = cloneNotebook(doc);
  if (patch.title !== undefined) setNotebookTitle(next, patch.title);
  if (patch.description !== undefined) next.description = String(patch.description);
  if (patch.folderId !== undefined) next.folderId = patch.folderId || null;
  if (patch.cover !== undefined) next.cover = normalizeTone(patch.cover, id);
  const saved = scheduleNotebookSave(next);
  notifyChanged();
  return saved;
}

export function renameNotebook(id: string, title: string): NotebookDoc | null {
  return updateNotebookMeta(id, { title });
}

export async function deleteNotebook(id: string): Promise<boolean> {
  const timer = pendingNotebookTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    pendingNotebookTimers.delete(id);
  }
  const existed = notebooks.has(id);
  notebooks.delete(id);
  dirtyNotebooks.delete(id);
  removeJournalNotebook(id);
  await nbDelete(NB_STORE_NOTEBOOKS, id);
  notifyChanged();
  return existed;
}

export function duplicateNotebook(id: string, opts: { folderId?: string | null } = {}): NotebookDoc | null {
  const source = notebooks.get(id);
  if (!source) return null;
  const copy = cloneNotebook(source);
  copy.id = newNotebookId();
  copy.blocks = copy.blocks.map((block) => {
    const duplicated = cloneBlocks([block])[0];
    duplicated.id = newBlockId();
    if (duplicated.type === "checklist") {
      const items = (duplicated as { items: { id: string; text: string; checked: boolean }[] }).items;
      items.forEach((item) => {
        item.id = newId("chk");
      });
    }
    return duplicated;
  });
  const title = `${notebookDisplayTitle(source)} (copia)`;
  setNotebookTitle(copy, title);
  copy.folderId = opts.folderId !== undefined ? opts.folderId : source.folderId;
  copy.cover = source.cover;
  copy.createdAt = nowIso();
  copy.updatedAt = nowIso();
  notebooks.set(copy.id, copy);
  scheduleNotebookSave(copy);
  notifyChanged();
  return cloneNotebook(notebooks.get(copy.id) || copy);
}

export function moveNotebook(id: string, folderId: string | null): NotebookDoc | null {
  return updateNotebookMeta(id, { folderId: folderId || null });
}

/* ---------- Carpetas: CRUD ---------- */

export function createFolder(name: string): NotebookFolder {
  const now = nowIso();
  const folder: NotebookFolder = {
    id: newFolderId(),
    name: String(name ?? "").trim() || "Carpeta sin título",
    createdAt: now,
    updatedAt: now,
  };
  folders.set(folder.id, folder);
  dirtyFolders.add(folder.id);
  writeJournalFolder(folder);
  setSaveState({ state: "saving", at: nowIso() });
  void persistFolder(folder);
  notifyChanged();
  return { ...folder };
}

export function getFolder(id: string): NotebookFolder | undefined {
  const folder = folders.get(id);
  return folder ? { ...folder } : undefined;
}

export function listFolders(): NotebookFolder[] {
  return [...folders.values()]
    .map((folder) => ({ ...folder }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export function renameFolder(id: string, name: string): NotebookFolder | null {
  const folder = folders.get(id);
  if (!folder) return null;
  const clean = String(name ?? "").trim();
  if (!clean) return null;
  const next: NotebookFolder = { ...folder, name: clean, updatedAt: nowIso() };
  folders.set(id, next);
  dirtyFolders.add(id);
  writeJournalFolder(next);
  setSaveState({ state: "saving", at: nowIso() });
  void persistFolder(next);
  notifyChanged();
  return { ...next };
}

export function duplicateFolder(id: string): { folder: NotebookFolder; notebooks: NotebookDoc[] } | null {
  const source = folders.get(id);
  if (!source) return null;
  const folder = createFolder(`${source.name} (copia)`);
  const copies: NotebookDoc[] = [];
  for (const doc of [...notebooks.values()]) {
    if (doc.folderId !== id) continue;
    const copy = duplicateNotebook(doc.id, { folderId: folder.id });
    if (copy) copies.push(copy);
  }
  return { folder, notebooks: copies };
}

/**
 * Elimina una carpeta y mueve su contenido (cuadernos) a la raíz para no
 * perder datos. Las notas se desasignan desde la capa de notas.
 */
export async function deleteFolder(id: string): Promise<{ deleted: boolean; movedNotebooks: number }> {
  if (!folders.has(id)) return { deleted: false, movedNotebooks: 0 };
  folders.delete(id);
  dirtyFolders.delete(id);
  const timer = pendingFolderTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    pendingFolderTimers.delete(id);
  }
  removeJournalFolder(id);
  await nbDelete(NB_STORE_FOLDERS, id);
  let moved = 0;
  for (const doc of [...notebooks.values()]) {
    if (doc.folderId !== id) continue;
    const next = cloneNotebook(doc);
    next.folderId = null;
    notebooks.set(next.id, next);
    scheduleNotebookSave(next);
    moved += 1;
  }
  notifyChanged();
  return { deleted: true, movedNotebooks: moved };
}

export function countFolderItems(folderId: string): number {
  let count = 0;
  for (const doc of notebooks.values()) if (doc.folderId === folderId) count += 1;
  return count;
}

/* ---------- Búsqueda ---------- */

export function searchNotebooks(query: string): NotebookDoc[] {
  const q = normalizeQuery(query);
  const all = listNotebooks();
  if (!q) return all;
  const terms = q.split(/\s+/).filter(Boolean);
  return all.filter((doc) => {
    const haystack = normalizeQuery(notebookSearchText(doc));
    return terms.every((term) => haystack.includes(term));
  });
}

export function searchFolders(query: string): NotebookFolder[] {
  const q = normalizeQuery(query);
  const all = listFolders();
  if (!q) return all;
  return all.filter((folder) => normalizeQuery(folder.name).includes(q));
}
