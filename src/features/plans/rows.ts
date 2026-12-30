/** Fila de lectura programada compartida por la vista de plan y la hoja del día. */
import { escapeHtml } from "../../app/data.ts";
import { icon } from "../../ui/icons.ts";
import { formatDayShort, type PlanStatus, type ReadingPlanItem } from "../../core/readingPlans.ts";

export interface ReadingRowOptions {
  showDate?: boolean;
  showStatus?: boolean;
  planStatus?: PlanStatus;
  today?: string;
  showRead?: boolean;
  showEdit?: boolean;
  showDelete?: boolean;
}

export function readingRowHtml(item: ReadingPlanItem, opts: ReadingRowOptions = {}): string {
  const done = item.status === "done";
  const today = opts.today || "";
  const overdue = !done && opts.planStatus === "active" && !!today && item.date < today;
  const metaParts: string[] = [];
  if (opts.showDate !== false) metaParts.push(formatDayShort(item.date));
  if (opts.showStatus !== false) {
    if (done) metaParts.push("Completada");
    else if (overdue) metaParts.push("Atrasada");
    else if (item.date === today) metaParts.push("Hoy");
    else metaParts.push("Pendiente");
  }
  const meta = metaParts.join(" · ");
  const toggleLabel = done
    ? `Desmarcar lectura: ${item.label}`
    : `Marcar como leída: ${item.label}`;
  const id = escapeHtml(item.id);
  const label = escapeHtml(item.label);
  return `<div class="reading-row${done ? " is-done" : ""}${overdue ? " is-overdue" : ""}" data-reading-id="${id}">
    <button type="button" class="reading-check" data-reading-toggle="${id}" aria-pressed="${done}" aria-label="${escapeHtml(toggleLabel)}" title="${escapeHtml(toggleLabel)}">${done ? icon("check", { size: 20 }) : ""}</button>
    <div class="reading-main">
      <span class="reading-label">${label}</span>
      ${meta ? `<span class="reading-meta">${escapeHtml(meta)}</span>` : ""}
    </div>
    <div class="reading-actions">
      ${opts.showRead !== false ? `<button type="button" class="reading-read" data-reading-read="${id}" aria-label="Leer ${label}" title="Leer en Lectura">${icon("menu_book", { size: 18 })}<span>Leer</span></button>` : ""}
      ${opts.showEdit !== false ? `<button type="button" class="reading-icon-btn" data-reading-edit="${id}" aria-label="Editar lectura ${label}" title="Editar lectura">${icon("edit", { size: 20 })}</button>` : ""}
      ${opts.showDelete !== false ? `<button type="button" class="reading-icon-btn reading-icon-danger" data-reading-delete="${id}" aria-label="Eliminar lectura ${label}" title="Eliminar lectura">${icon("delete", { size: 20 })}</button>` : ""}
    </div>
  </div>`;
}
