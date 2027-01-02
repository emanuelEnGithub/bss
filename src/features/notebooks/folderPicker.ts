import { ensureNotebooksLoaded, listFolders } from "../../core/notebooks/store.ts";
import { closeTopLayer, openDialog } from "./dialogs.ts";
import { esc, escAttr } from "./dom.ts";
import { nbIcon } from "./icons.ts";

export interface MoveDialogOptions {
  currentFolderId: string | null;
  title?: string;
  onPick: (folderId: string | null) => void | Promise<void>;
}

/** Diálogo para mover una nota o un cuaderno a una carpeta (o a la raíz). */
export function openMoveDialog(opts: MoveDialogOptions): void {
  void ensureNotebooksLoaded().then(() => {
    const folders = listFolders();
    const row = (id: string | null, name: string, icon: string) => {
      const current = (opts.currentFolderId || null) === id;
      return `<button type="button" class="nb-move-item${current ? " is-current" : ""}" data-nb-move-target="${escAttr(
        id ?? "root"
      )}">
        <span class="nb-move-ico">${nbIcon(icon, 18)}</span>
        <span class="nb-move-name">${esc(name)}</span>
        ${current ? `<span class="nb-move-check">${nbIcon("check", 16)}</span>` : ""}
      </button>`;
    };
    const rows = [
      row(null, "Biblioteca (sin carpeta)", "notebook"),
      ...folders.map((f) => row(f.id, f.name, "folder")),
    ].join("");
    openDialog({
      title: opts.title || "Mover a carpeta",
      bodyHtml: `<div class="nb-move-list">${rows}</div>`,
      hideConfirm: true,
      cancelLabel: "Cerrar",
      onOpen: (dialog) => {
        dialog.querySelectorAll<HTMLElement>("[data-nb-move-target]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const raw = btn.getAttribute("data-nb-move-target") || "root";
            const target = raw === "root" ? null : raw;
            closeTopLayer();
            void opts.onPick(target);
          });
        });
      },
    });
  });
}
