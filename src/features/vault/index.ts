import { openStrongByCode } from "../../ui/interlinearSheet.ts";
import {
  createVaultNote,
  ensureVaultLoaded,
  flushVault,
  getVerseNoteText,
  getVerseNotes,
  listVaultNotes,
  saveVaultNoteNow,
  scheduleVerseNoteSave,
  sharedVerseNoteId,
} from "../../core/vault/store.ts";
import { refFromSegmentId } from "../../core/vault/refs.ts";
import { byId } from "../../app/data.ts";
import { verseNoteContext } from "../../app/data.ts";
import { makeSheetHost } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import { registerAction, registerGlobalTool, registerInit, registerView, runAction } from "../../app/registry.ts";
import { state, type ViewName } from "../../app/state.ts";
import { vaultView } from "./vaultView.ts";

let notesReturnView: ViewName = "home";

function showVault(): void {
  if (state.currentView !== "vault") notesReturnView = state.currentView;
  showView("vault");
}

function openNotesView(noteId?: string): void {
  showVault();
  if (noteId) vaultView.openNote(noteId);
}

function openNewNote(): void {
  showVault();
  vaultView.openNewNote();
}

function openWordNoteInVault(noteId: string): void {
  showVault();
  if (noteId) vaultView.openWordNote(noteId);
}

function openStrongFromVault(code: string): void {
  openStrongByCode(makeSheetHost(), code);
}

/** Abre la nota del versículo: específica de la versión, compartida o nueva compartida. */
async function openVerseNoteInVault(segmentId: string): Promise<void> {
  await ensureVaultLoaded();
  const ta = byId("sheet-body")?.querySelector<HTMLTextAreaElement>("textarea[data-segment-id]");
  const ctx = verseNoteContext(segmentId);
  // Solo se vuelca texto cambiado. Un textarea vacío no borra la nota existente ni crea una nota vacía.
  const draft = ta && ta.value !== getVerseNoteText(segmentId, ctx) ? ta.value : null;
  if (draft !== null) {
    scheduleVerseNoteSave(segmentId, draft, ctx);
    await flushVault();
  }
  const { shared, specific, verseKey } = getVerseNotes(segmentId, ctx);
  const existing = specific || shared;
  if (existing) {
    openNotesView(existing.id);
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
  openNotesView(note.id);
}

export function register(): void {
  registerView({ id: "vault", onShow: () => vaultView.onShow(), onHide: () => vaultView.onHide() });
  registerAction("vault:open", (noteId?: string) => openNotesView(noteId));
  registerAction("vault:newNote", () => openNewNote());
  registerAction("vault:openVerseNote", (segmentId: string) => openVerseNoteInVault(segmentId));
  registerAction("vault:openWordNote", (noteId: string) => openWordNoteInVault(noteId));
  registerGlobalTool({ key: "notas", label: "Notas", short: "Generales y por versículo", ico: "notes", open: () => openNotesView() });
  registerGlobalTool({ key: "nota", label: "Nueva nota", short: "General", ico: "sticky_note_2", open: () => openNewNote() });
  registerInit(() => {
    vaultView.init({
      onBack: () => showView(notesReturnView === "vault" ? "home" : notesReturnView),
      openVerse: (file, chapter, verse) => {
        void runAction("reading:open", file, chapter, verse !== undefined ? verse : null);
      },
      openStrong: (code) => openStrongFromVault(code),
    });
  });
}

export { listVaultNotes };
