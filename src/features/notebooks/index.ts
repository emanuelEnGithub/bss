/**
 * Feature Notebooks: sustituye la antigua sección de Notas.
 * Mantiene la vista `vault` y las acciones `vault:*` para conservar las
 * integraciones del lector, el drawer, las notas de palabra y las herramientas.
 */
import { registerAction, registerGlobalTool, registerInit, registerView, runAction } from "../../app/registry.ts";
import { showView } from "../../app/router.ts";
import { makeSheetHost } from "../../app/sheet.ts";
import { state, type ViewName } from "../../app/state.ts";
import { openStrongByCode } from "../../ui/interlinearSheet.ts";
import { insertVerseFromReader } from "./bible.ts";
import { controller } from "./controller.ts";
import "./styles.css";

let notesReturnView: ViewName = "home";

function rememberReturn(): void {
  if (state.currentView !== "vault") notesReturnView = state.currentView;
}

function openNotesView(noteId?: string): void {
  rememberReturn();
  if (noteId) void controller.openNote(noteId);
  else void controller.openRoot();
}

function openNewNote(): void {
  rememberReturn();
  void controller.openNewNote();
}

function openWordNoteInVault(noteId: string): void {
  rememberReturn();
  void controller.openWordNote(noteId);
}

function openNotebookInVault(noteId: string): void {
  rememberReturn();
  void controller.openNotebook(noteId);
}

function openVerseNoteInVault(segmentId: string): void {
  rememberReturn();
  void controller.openVerseNote(segmentId);
}

export function register(): void {
  registerView({
    id: "vault",
    onShow: () => controller.onShow(),
    onHide: () => controller.onHide(),
  });
  registerAction("vault:open", (noteId?: string) => openNotesView(noteId));
  registerAction("vault:newNote", () => openNewNote());
  registerAction("vault:openVerseNote", (segmentId: string) => openVerseNoteInVault(segmentId));
  registerAction("vault:openWordNote", (noteId: string) => openWordNoteInVault(noteId));
  registerAction("vault:openNotebook", (noteId: string) => openNotebookInVault(noteId));
  registerAction("notebooks:insertVerse", (segmentId: string) => insertVerseFromReader(String(segmentId || "")));
  registerGlobalTool({
    key: "notas",
    label: "Notebooks",
    short: "Cuadernos, notas y carpetas",
    ico: "notes",
    open: () => openNotesView(),
  });
  registerGlobalTool({
    key: "nota",
    label: "Nueva nota",
    short: "Nota individual",
    ico: "sticky_note_2",
    open: () => openNewNote(),
  });
  registerInit(() => {
    controller.init({
      onBack: () => showView(notesReturnView === "vault" ? "home" : notesReturnView),
      openVerse: (file, chapter, verse) => {
        void runAction("reading:open", file, chapter, verse !== undefined ? verse : null);
      },
      openStrong: (code) => openStrongByCode(makeSheetHost(), code),
    });
  });
}
