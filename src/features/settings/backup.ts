/**
 * Copia de seguridad y restauración completa desde Configuración.
 *
 * Exporta los 10 almacenes de usuario de IndexedDB y las preferencias en un
 * único JSON versionado; la restauración valida el archivo, muestra una vista
 * previa con recuentos por almacén y permite fusionar o reemplazar.
 */
import { emit } from "../../app/bus.ts";
import { escapeHtml } from "../../app/data.ts";
import { closeSheet, openSheetView } from "../../app/sheet.ts";
import {
  BACKUP_NOTEBOOK_STORES,
  BACKUP_STORES,
  parseBackupText,
  planRestore,
  previewBackup,
  previewNotebookBackup,
  serializeBackup,
  type BackupDataInput,
  type BackupFile,
  type BackupNotebookStores,
  type BackupRecord,
  type BackupStores,
  type RestoreMode,
} from "../../core/backup.ts";
import { storeApplyBatch, storeGetAll } from "../../core/cache/idb.ts";
import { nbApplyBatch, nbGetAll, NB_STORE_FOLDERS, NB_STORE_NOTEBOOKS, type NbStore } from "../../core/notebooks/db.ts";
import { reloadChapterMarks } from "../../core/chapterMarksStore.ts";
import { reloadHighlights } from "../../core/highlightStore.ts";
import { PREF_KEYS, preferences, type PrefKey } from "../../core/preferences.ts";
import { reloadReadingPlans } from "../../core/readingPlanStore.ts";
import { reloadReadingSessions } from "../../core/readingSessionStore.ts";
import { flushVault, reloadVault } from "../../core/vault/store.ts";
import { flushNotebooks, reloadNotebooks } from "../../core/notebooks/store.ts";
import { reloadWordNotes } from "../../core/wordNoteStore.ts";
import { applyVisualPreferences } from "./apply.ts";

let toastEl: HTMLElement | null = null;
let toastTimer = 0;
let fileInput: HTMLInputElement | null = null;
let pendingOnDone: (() => void) | null = null;

function showConfigToast(message: string, isError = false): void {
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.id = "config-toast";
    toastEl.className = "config-toast";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.toggle("is-error", isError);
  toastEl.hidden = false;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (toastEl) toastEl.hidden = true;
  }, isError ? 7000 : 4500);
}

function downloadJson(name: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

type BackupSnapshot = BackupStores & BackupNotebookStores;

function cleanRecords(records: unknown): BackupRecord[] {
  return (Array.isArray(records) ? records : []).filter(
    (r): r is BackupRecord => typeof r === "object" && r !== null && !Array.isArray(r)
  );
}

async function readCleanStore(store: string): Promise<BackupRecord[]> {
  return cleanRecords(await storeGetAll<BackupRecord>(store));
}

async function readCleanNotebookStore(store: NbStore): Promise<BackupRecord[]> {
  return cleanRecords(await nbGetAll<BackupRecord>(store));
}

function nbStoreOf(store: (typeof BACKUP_NOTEBOOK_STORES)[number]): NbStore {
  return store === "notebook_folders" ? NB_STORE_FOLDERS : NB_STORE_NOTEBOOKS;
}

async function readAllStores(): Promise<BackupSnapshot> {
  const legacy = await Promise.all(
    BACKUP_STORES.map(async (store) => [store, await readCleanStore(store)] as const)
  );
  const notebooks = await Promise.all(
    BACKUP_NOTEBOOK_STORES.map(async (store) => [store, await readCleanNotebookStore(nbStoreOf(store))] as const)
  );
  const out = {} as BackupSnapshot;
  for (const [store, records] of legacy) out[store] = records;
  for (const [store, records] of notebooks) out[store] = records;
  return out;
}

function backupFileName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `bss-backup-${stamp}.json`;
}

export async function exportBackup(): Promise<void> {
  try {
    await Promise.all([flushVault(), flushNotebooks()]);
    const stores = await readAllStores();
    const data: BackupDataInput = { ...stores, preferences: preferences.all() };
    const now = new Date();
    const json = serializeBackup(data, now.toISOString());
    downloadJson(backupFileName(now), json);
    const total =
      BACKUP_STORES.reduce((sum, store) => sum + stores[store].length, 0) +
      BACKUP_NOTEBOOK_STORES.reduce((sum, store) => sum + stores[store].length, 0);
    showConfigToast(`Copia de seguridad exportada: ${total} registro(s) y preferencias.`);
  } catch (err) {
    console.error(err);
    showConfigToast("No se pudo crear la copia de seguridad.", true);
  }
}

function formatExportedAt(raw: string): string {
  if (!raw) return "fecha desconocida";
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) return raw;
  try {
    return date.toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return raw;
  }
}

function previewHtml(backup: BackupFile, current: BackupSnapshot): string {
  const rows = [...previewBackup(backup, current), ...previewNotebookBackup(backup, current)];
  const rowsHtml = rows
    .map(
      (row) => `<div class="backup-count-row">
        <span class="backup-count-label">${escapeHtml(row.label)}</span>
        <span class="backup-count-val">En copia: <strong>${row.backupCount}</strong></span>
        <span class="backup-count-val">Actuales: ${row.currentCount}</span>
      </div>`
    )
    .join("");
  return `<div class="backup-preview">
    <p class="sheet-placeholder">Copia válida (versión ${backup.version}) exportada el ${escapeHtml(
      formatExportedAt(backup.exportedAt)
    )}. Revisa los recuentos antes de confirmar.</p>
    <div class="backup-counts">${rowsHtml}</div>
    <p class="sheet-placeholder">También se aplicarán las preferencias incluidas en la copia.</p>
    <div class="backup-modes" role="group" aria-label="Modo de restauración">
      <button type="button" class="backup-mode is-active" data-backup-mode="merge" aria-pressed="true">
        <strong>Fusionar (recomendado)</strong>
        <span>Añade lo que falta y solo actualiza registros con updatedAt más reciente. Conserva el resto.</span>
      </button>
      <button type="button" class="backup-mode" data-backup-mode="replace" aria-pressed="false">
        <strong>Reemplazar</strong>
        <span>Sustituye todos los datos actuales por los de la copia y elimina lo que no esté en ella.</span>
      </button>
    </div>
    <div class="config-confirm-actions">
      <button type="button" class="m3-btn btn-tonal" data-backup-action="cancel">Cancelar</button>
      <button type="button" class="m3-btn btn-filled" data-backup-action="confirm">Restaurar</button>
    </div>
  </div>`;
}

async function applyRestore(backup: BackupFile, current: BackupSnapshot, mode: RestoreMode): Promise<string> {
  const plan = planRestore(backup, current, preferences.all(), mode);
  const ops = BACKUP_STORES.map((store) => ({
    store,
    put: plan.stores[store].put,
    remove: plan.stores[store].remove,
  })).filter((op) => op.put.length > 0 || op.remove.length > 0);
  const nbOps = BACKUP_NOTEBOOK_STORES.map((store) => ({
    store: nbStoreOf(store),
    put: plan[store].put,
    remove: plan[store].remove,
  })).filter((op) => op.put.length > 0 || op.remove.length > 0);
  const nbApplied = await nbApplyBatch(nbOps);
  if (!nbApplied) {
    throw new Error("el navegador rechazó la escritura de los cuadernos; no se modificó nada");
  }
  const applied = await storeApplyBatch(ops);
  if (!applied) {
    // Revierte los cuadernos ya escritos para dejar los datos como estaban.
    if (nbOps.length > 0) {
      await nbApplyBatch(
        BACKUP_NOTEBOOK_STORES.map((store) => {
          const key = "id";
          const currentKeys = new Set((current[store] || []).map((r) => String(r[key] ?? "")));
          const added = plan[store].put.map((r) => String(r[key] ?? "")).filter((k) => k && !currentKeys.has(k));
          return { store: nbStoreOf(store), put: current[store] || [], remove: added };
        })
      );
    }
    throw new Error("el navegador rechazó la escritura de los datos; no se modificó nada");
  }
  if (plan.resetPreferences) preferences.resetAll();
  for (const key of PREF_KEYS) {
    if (Object.prototype.hasOwnProperty.call(plan.preferences, key)) {
      preferences.set(key as PrefKey, plan.preferences[key]);
    }
  }
  applyVisualPreferences();
  await Promise.all([
    reloadVault(),
    reloadNotebooks(),
    reloadHighlights(),
    reloadWordNotes(),
    reloadReadingPlans(),
    reloadReadingSessions(),
    reloadChapterMarks(),
  ]);
  emit("wordnotes:changed");
  emit("plans:changed");
  const s = plan.summary;
  const verb = mode === "replace" ? "reemplazada" : "fusionada";
  return `Copia ${verb}: ${s.added} añadido(s), ${s.updated} actualizado(s), ${s.kept} conservado(s), ${s.removed} eliminado(s).`;
}

function openRestorePreview(backup: BackupFile, current: BackupSnapshot, onDone: () => void): void {
  let mode: RestoreMode = "merge";
  let busy = false;
  openSheetView("Restaurar copia de seguridad", previewHtml(backup, current), {
    click: (e) => {
      const target = e.target as Element;
      const modeBtn = target.closest<HTMLElement>("[data-backup-mode]");
      if (modeBtn) {
        const value = modeBtn.getAttribute("data-backup-mode");
        if (value === "merge" || value === "replace") {
          mode = value;
          document.querySelectorAll<HTMLElement>(".backup-mode").forEach((btn) => {
            const active = btn.getAttribute("data-backup-mode") === mode;
            btn.classList.toggle("is-active", active);
            btn.setAttribute("aria-pressed", active ? "true" : "false");
          });
        }
        return;
      }
      const actionBtn = target.closest<HTMLElement>("[data-backup-action]");
      if (!actionBtn) return;
      const action = actionBtn.getAttribute("data-backup-action");
      if (action === "cancel") {
        closeSheet();
        return;
      }
      if (action !== "confirm" || busy) return;
      busy = true;
      actionBtn.setAttribute("disabled", "disabled");
      actionBtn.textContent = "Restaurando…";
      closeSheet();
      void applyRestore(backup, current, mode)
        .then((message) => {
          showConfigToast(message);
          onDone();
        })
        .catch((err) => {
          console.error(err);
          const detail = err instanceof Error ? err.message : "error al escribir los datos";
          showConfigToast(`No se pudo restaurar la copia de seguridad: ${detail}.`, true);
          onDone();
        });
    },
  });
}

async function handleBackupFile(file: File, onDone: () => void): Promise<void> {
  let text: string;
  try {
    text = await file.text();
  } catch (err) {
    console.error(err);
    showConfigToast("No se pudo leer el archivo de copia de seguridad.", true);
    return;
  }
  const result = parseBackupText(text);
  if (!result.ok) {
    showConfigToast(`Copia no válida: ${result.error}`, true);
    return;
  }
  try {
    const current = await readAllStores();
    openRestorePreview(result.backup, current, onDone);
  } catch (err) {
    console.error(err);
    showConfigToast("No se pudo preparar la restauración de la copia.", true);
  }
}

export function startBackupImport(onDone: () => void): void {
  pendingOnDone = onDone;
  if (!fileInput) {
    fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".json,application/json";
    fileInput.id = "config-backup-file";
    fileInput.hidden = true;
    fileInput.addEventListener("change", () => {
      const file = fileInput?.files?.[0];
      if (fileInput) fileInput.value = "";
      if (file) void handleBackupFile(file, () => pendingOnDone?.());
    });
    document.body.appendChild(fileInput);
  }
  fileInput.click();
}
