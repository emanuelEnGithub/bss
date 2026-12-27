import { openStrongByCode } from "../../ui/interlinearSheet.ts";
import {
  createVaultNote,
  ensureVaultLoaded,
  flushVault,
  getVaultNote,
  listVaultNotes,
  scheduleVerseNoteSave,
  verseNoteId,
} from "../../core/vault/store.ts";
import { refFromSegmentId } from "../../core/vault/refs.ts";
import { escapeHtml, byId } from "../../app/data.ts";
import { closeSheet, openSheetView, makeSheetHost } from "../../app/sheet.ts";
import { showView } from "../../app/router.ts";
import { registerAction, registerGlobalTool, registerInit, registerView, runAction } from "../../app/registry.ts";
import { vaultView } from "./vaultView.ts";
async function openNotesSheet(): Promise<void> {
  await ensureVaultLoaded();
  const notes = listVaultNotes();
  const html = `<div class="note-sheet-actions">
      <button type="button" class="m3-btn btn-filled" data-action="open-vault">Abrir Vault</button>
    </div>${
      notes.length
        ? `<div class="note-list">${notes
            .map(
              (n) => `<button type="button" class="note-item" data-open-vault-id="${escapeHtml(n.id)}">
            <div class="note-item-ref">${escapeHtml(n.ref || "Nota")}</div>
            <div class="note-item-text">${escapeHtml(n.plainText || n.bodyMd || "Nota vacía")}</div>
          </button>`
            )
            .join("")}</div>`
        : `<p class="sheet-placeholder">Aún no hay notas guardadas.</p>`
    }`;
  openSheetView("Notas", html, {
    click: (e) => {
      const target = e.target as Element;
      if (target.closest("[data-action='open-vault']")) {
        openVaultView();
        return;
      }
      const item = target.closest("[data-open-vault-id]");
      if (item) {
        const id = item.getAttribute("data-open-vault-id");
        if (id) {
          closeSheet();
          openVaultView(id);
        }
      }
    },
  });
}

function openVaultView(noteId?: string): void {
  showView("vault");
  if (noteId) vaultView.openNote(noteId);
}

function openStrongFromVault(code: string): void {
  openStrongByCode(makeSheetHost(), code);
}

async function openVerseNoteInVault(segmentId: string): Promise<void> {
  await ensureVaultLoaded();
  const ta = byId("sheet-body")?.querySelector<HTMLTextAreaElement>("textarea[data-segment-id]");
  if (ta) scheduleVerseNoteSave(segmentId, ta.value);
  await flushVault();
  let note = getVaultNote(verseNoteId(segmentId));
  if (!note) {
    const ref = refFromSegmentId(segmentId);
    note = await createVaultNote({ title: ref || segmentId, ref: ref || undefined, bodyMd: ta?.value || "" });
  }
  closeSheet();
  openVaultView(note.id);
}
export function register(): void {
  registerView({ id: "vault", onShow: () => vaultView.onShow(), onHide: () => vaultView.onHide() });
  registerAction("vault:notesSheet", () => openNotesSheet());
  registerAction("vault:open", (noteId?: string) => openVaultView(noteId));
  registerAction("vault:openVerseNote", (segmentId: string) => openVerseNoteInVault(segmentId));
  registerGlobalTool({ key: "notas", label: "Notas", short: "Guardadas", ico: "✎", open: () => void openNotesSheet() });
  registerGlobalTool({ key: "vault", label: "Vault Obsidian", short: "Notas MD", ico: "◈", open: () => openVaultView() });
  registerInit(() => {
    vaultView.init({
      onBack: () => showView("home"),
      openVerse: (file, chapter, verse) => {
        void runAction("reading:open", file, chapter, verse !== undefined ? verse : null);
      },
      openStrong: (code) => openStrongFromVault(code),
    });
  });
}
