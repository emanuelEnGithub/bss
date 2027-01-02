/**
 * Controlador de la vista Notebooks (id de vista `vault` por compatibilidad):
 * enruta entre biblioteca, editor de cuadernos, editor de notas y notas de
 * palabra; conserva el estado de la biblioteca y evita perder cambios al
 * cambiar de pantalla.
 */
import { showView } from "../../app/router.ts";
import { state } from "../../app/state.ts";
import {
  createVaultNote,
  ensureVaultLoaded,
  flushVault,
  getVerseNoteText,
  getVerseNotes,
  getVaultNote,
  saveVaultNoteNow,
  scheduleVerseNoteSave,
  sharedVerseNoteId,
} from "../../core/vault/store.ts";
import { refFromSegmentId } from "../../core/vault/refs.ts";
import { verseNoteContext } from "../../app/data.ts";
import { createNotebook, ensureNotebooksLoaded, getNotebook } from "../../core/notebooks/store.ts";
import { ensureWordNotesLoaded, getWordNote } from "../../core/wordNoteStore.ts";
import { closeAllLayers, initNotebookLayers, showToast } from "./dialogs.ts";
import { mountLibrary, type LibraryHost, type LibraryState } from "./library.ts";
import {
  hideTrigger,
  initNoteEditorGlobals,
  mountNoteEditor,
  mountWordNoteEditor,
  type EditorHandle,
  type NoteEditorHost,
} from "./noteEditor.ts";
import { mountNotebookEditor, type NotebookEditorHandle } from "./notebookEditor.ts";

export interface NotebooksHost {
  onBack: () => void;
  openVerse: (file: string, chapter: number, verse?: number) => void;
  openStrong: (code: string) => void;
}

type Mode = "library" | "notebook" | "note" | "word";

let host: NotebooksHost | null = null;
let mode: Mode = "library";
let activeNotebookId: string | null = null;
let activeNoteId: string | null = null;
let activeWordId: string | null = null;
let mountedKey: string | null = null;
let libraryState: LibraryState = { folderId: null, filter: "all", query: "" };
let noteHandle: EditorHandle | null = null;
let notebookHandle: NotebookEditorHandle | null = null;
let wordHandle: EditorHandle | null = null;
let renderSeq = 0;
let focusOnMount = false;

function rootEl(): HTMLElement | null {
  return document.getElementById("nb-root");
}

function noteEditorHost(): NoteEditorHost {
  return {
    onBack: () => {
      noteHandle = null;
      wordHandle = null;
      mountedKey = null;
      mode = "library";
      activeNoteId = null;
      activeWordId = null;
      void renderCurrent();
    },
    openVerse: (file, chapter, verse) => host?.openVerse(file, chapter, verse),
    openStrong: (code) => host?.openStrong(code),
    openNote: (id) => {
      void openNote(id);
    },
    openWordNote: (id) => {
      void openWordNote(id);
    },
  };
}

function libraryHost(): LibraryHost {
  return {
    backToPreviousView: () => host?.onBack(),
    openNotebook: (id) => {
      void openNotebook(id);
    },
    openNote: (id, focus) => {
      void openNote(id, focus);
    },
    openWordNote: (id) => {
      void openWordNote(id);
    },
    createNote: (folderId) => {
      void openNewNote(folderId);
    },
    createNotebook: (folderId) => {
      void openNewNotebook(folderId);
    },
  };
}

async function releaseActiveEditor(): Promise<void> {
  const nh = notebookHandle;
  notebookHandle = null;
  if (nh) await nh.dispose();
  const eh = noteHandle;
  noteHandle = null;
  if (eh) await eh.flush();
  const wh = wordHandle;
  wordHandle = null;
  if (wh) await wh.flush();
  hideTrigger();
  closeAllLayers();
  mountedKey = null;
}

async function renderCurrent(): Promise<void> {
  const seq = ++renderSeq;
  const root = rootEl();
  if (!root) return;
  if (mode === "library") {
    await Promise.all([ensureVaultLoaded(), ensureWordNotesLoaded(), ensureNotebooksLoaded()]);
    if (seq !== renderSeq) return;
    mountedKey = "library";
    await mountLibrary(root, libraryState, libraryHost(), () => seq !== renderSeq);
    return;
  }
  if (mode === "notebook") {
    await ensureNotebooksLoaded();
    if (seq !== renderSeq) return;
    if (!activeNotebookId || !getNotebook(activeNotebookId)) {
      mode = "library";
      showToast("El cuaderno ya no existe.");
      await renderCurrent();
      return;
    }
    const id = activeNotebookId;
    const focus = focusOnMount;
    focusOnMount = false;
    mountedKey = `notebook:${id}`;
    notebookHandle = await mountNotebookEditor(root, id, {
      onBack: () => {
        notebookHandle = null;
        activeNotebookId = null;
        mountedKey = null;
        mode = "library";
        void renderCurrent();
      },
    }, { focus });
    return;
  }
  if (mode === "note") {
    await ensureVaultLoaded();
    if (seq !== renderSeq) return;
    if (!activeNoteId || !getVaultNote(activeNoteId)) {
      mode = "library";
      activeNoteId = null;
      await renderCurrent();
      return;
    }
    const id = activeNoteId;
    const focus = focusOnMount;
    focusOnMount = false;
    mountedKey = `note:${id}`;
    noteHandle = await mountNoteEditor(root, id, noteEditorHost(), { focus });
    return;
  }
  await ensureWordNotesLoaded();
  if (seq !== renderSeq) return;
  if (!activeWordId || !getWordNote(activeWordId)) {
    mode = "library";
    activeWordId = null;
    await renderCurrent();
    return;
  }
  const wordId = activeWordId;
  const focus = focusOnMount;
  focusOnMount = false;
  mountedKey = `word:${wordId}`;
  wordHandle = await mountWordNoteEditor(root, wordId, noteEditorHost(), { focus });
}

function present(): void {
  if (state.currentView !== "vault") {
    showView("vault");
  } else {
    void renderCurrent();
  }
}

async function openLibrary(): Promise<void> {
  await releaseActiveEditor();
  mode = "library";
  activeNotebookId = null;
  activeNoteId = null;
  activeWordId = null;
  present();
}

async function openNotebook(id: string): Promise<void> {
  await releaseActiveEditor();
  await ensureNotebooksLoaded();
  if (!getNotebook(id)) {
    showToast("No se encontró el cuaderno.");
    await openLibrary();
    return;
  }
  mode = "notebook";
  activeNotebookId = id;
  activeNoteId = null;
  activeWordId = null;
  focusOnMount = false;
  present();
}

async function openNote(id: string, focus = false): Promise<void> {
  await releaseActiveEditor();
  await ensureVaultLoaded();
  if (!getVaultNote(id)) {
    showToast("No se encontró la nota.");
    await openLibrary();
    return;
  }
  mode = "note";
  activeNoteId = id;
  activeWordId = null;
  activeNotebookId = null;
  focusOnMount = focus;
  present();
}

async function openWordNote(id: string): Promise<void> {
  await releaseActiveEditor();
  await ensureWordNotesLoaded();
  if (!getWordNote(id)) {
    showToast("No se encontró la nota de palabra.");
    await openLibrary();
    return;
  }
  mode = "word";
  activeWordId = id;
  activeNoteId = null;
  activeNotebookId = null;
  focusOnMount = false;
  present();
}

async function openNewNote(folderId?: string | null): Promise<void> {
  await releaseActiveEditor();
  await ensureVaultLoaded();
  const folder = folderId !== undefined ? folderId : libraryState.folderId;
  const note = await createVaultNote({ folderId: folder || null });
  mode = "note";
  activeNoteId = note.id;
  activeWordId = null;
  activeNotebookId = null;
  focusOnMount = true;
  present();
}

async function openNewNotebook(folderId?: string | null): Promise<void> {
  await releaseActiveEditor();
  await ensureNotebooksLoaded();
  const folder = folderId !== undefined ? folderId : libraryState.folderId;
  const doc = createNotebook({ folderId: folder || null });
  mode = "notebook";
  activeNotebookId = doc.id;
  activeNoteId = null;
  activeWordId = null;
  focusOnMount = true;
  present();
}

async function openVerseNote(segmentId: string): Promise<void> {
  await ensureVaultLoaded();
  const ta = document.getElementById("sheet-body")?.querySelector<HTMLTextAreaElement>("textarea[data-segment-id]");
  const ctx = verseNoteContext(segmentId);
  const draft = ta && ta.value !== getVerseNoteText(segmentId, ctx) ? ta.value : null;
  if (draft !== null) {
    scheduleVerseNoteSave(segmentId, draft, ctx);
    await flushVault();
  }
  const { shared, specific, verseKey } = getVerseNotes(segmentId, ctx);
  const existing = specific || shared;
  if (existing) {
    await openNote(existing.id);
    return;
  }
  const ref = refFromSegmentId(segmentId);
  const note = verseKey
    ? await saveVaultNoteNow({
        id: sharedVerseNoteId(verseKey),
        verseKey,
        versionId: null,
        title: ref || segmentId,
        ref: ref || undefined,
        bodyMd: draft ?? "",
      })
    : await createVaultNote({ title: ref || segmentId, ref: ref || undefined, bodyMd: draft ?? "" });
  await openNote(note.id);
}

export const controller = {
  init(viewHost: NotebooksHost): void {
    host = viewHost;
    initNotebookLayers();
    initNoteEditorGlobals();
  },
  onShow(): void {
    if (mode === "library") {
      void renderCurrent();
      return;
    }
    const root = rootEl();
    const hasEditor = Boolean(root?.querySelector(".nb-editor, .nb-note-editor"));
    if (mountedKey && hasEditor) return;
    void renderCurrent();
  },
  onHide(): void {
    hideTrigger();
    closeAllLayers();
    if (notebookHandle) void notebookHandle.flush();
    if (noteHandle) void noteHandle.flush();
    if (wordHandle) void wordHandle.flush();
  },
  openLibrary,
  /** Abre Notebooks conservando el editor activo si ya había uno montado. */
  async openRoot(): Promise<void> {
    const root = rootEl();
    if (mode !== "library" && root?.querySelector(".nb-editor, .nb-note-editor")) {
      present();
      return;
    }
    await openLibrary();
  },
  openNotebook,
  openNote,
  openWordNote,
  openNewNote,
  openNewNotebook,
  openVerseNote,
  getLibraryState: () => libraryState,
};
