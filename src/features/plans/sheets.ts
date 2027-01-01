/**
 * Hojas inferiores (bottom sheet) de Planes de lectura: crear (plantilla o
 * personalizado), editar plan, añadir/editar lectura, confirmar borrado y
 * detalle de un día del calendario. Todas usan la capa "sheet" del host único,
 * así que el botón atrás las cierra antes que la vista.
 */
import { byId, ensureBooks, escapeHtml } from "../../app/data.ts";
import { closeSheet, openSheetView, type SheetHandlers, type SheetSize } from "../../app/sheet.ts";
import { hasAction, runAction } from "../../app/registry.ts";
import { icon } from "../../ui/icons.ts";
import {
  addDays,
  formatDayLong,
  formatDayWithWeekday,
  getPlanTemplate,
  isValidDayKey,
  passageLabel,
  PLAN_TEMPLATES,
  planEndDate,
  todayKey,
  type BookLike,
  type MonthDay,
  type PlanScheduleInput,
  type PlanTemplate,
  type ReadingPlan,
  type ReadingPlanItem,
} from "../../core/readingPlans.ts";
import {
  addPlanItem,
  createPlan,
  deletePlanItem,
  getMonthViewFor,
  getPlan,
  getPlanItem,
  listPlanItems,
  togglePlanItem,
  updatePlan,
  updatePlanItem,
} from "../../core/readingPlanStore.ts";
import { openPlanDetailFromSheet, refreshPlansView, unwindPlansLayers } from "./stack.ts";
import { dayStatusLabel, formatDurationMs } from "./format.ts";
import { readingRowHtml } from "./rows.ts";

function attr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function renderSheet(
  title: string,
  html: string,
  handlers: SheetHandlers,
  opts: { scrollBottom?: boolean; size?: SheetSize } = {}
): void {
  const body = byId("sheet-body");
  const top = body?.scrollTop ?? 0;
  openSheetView(title, html, handlers, opts.size ? { size: opts.size } : undefined);
  if (body) body.scrollTop = opts.scrollBottom ? body.scrollHeight : top;
}

function bookFor(books: BookLike[], file: string): BookLike | undefined {
  return books.find((b) => b.file === file);
}

async function loadBooks(): Promise<BookLike[]> {
  try {
    const books = await ensureBooks();
    return Array.isArray(books) ? books : [];
  } catch (err) {
    console.error(err);
    return [];
  }
}

function errorText(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return msg || fallback;
}

function parseOptVerse(value: string): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : Number.NaN;
}

/** Fecha por defecto dentro del rango del plan (hoy si está dentro; si no, el extremo más cercano). */
export function defaultReadingDate(plan: ReadingPlan, today: string = todayKey()): string {
  const end = planEndDate(plan);
  if (today < plan.startDate) return plan.startDate;
  if (today > end) return end;
  return today;
}

/* ---------- Confirmación de acciones destructivas ---------- */

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
}

export function openConfirmSheet(opts: ConfirmOptions): void {
  const html = `<p class="plan-confirm-text">${escapeHtml(opts.message)}</p>
    <div class="plan-sheet-actions">
      <button type="button" class="m3-btn btn-text" data-confirm-cancel="1">Cancelar</button>
      <button type="button" class="m3-btn ${opts.danger === false ? "btn-filled" : "btn-danger"}" data-confirm-ok="1">${escapeHtml(opts.confirmLabel || "Confirmar")}</button>
    </div>`;
  openSheetView(
    opts.title,
    html,
    {
      click: (e) => {
        const target = e.target as Element;
        if (target.closest("[data-confirm-cancel]")) {
          closeSheet();
          return;
        }
        if (target.closest("[data-confirm-ok]")) {
          closeSheet();
          void Promise.resolve(opts.onConfirm()).catch((err) => console.error(err));
        }
      },
    },
    { size: "compact" }
  );
}

/* ---------- Crear plan ---------- */

interface ManualRow {
  key: string;
  date: string;
  bookFile: string;
  chapter: number;
  startVerse: string;
  endVerse: string;
}

interface CreateDraft {
  mode: "template" | "manual";
  templateId: string;
  name: string;
  description: string;
  startDate: string;
  durationDays: number;
  rows: ManualRow[];
  error: string;
}

let createDraft: CreateDraft | null = null;
let rowSeq = 0;

function defaultRow(books: BookLike[], date: string): ManualRow {
  rowSeq += 1;
  const book = books[0];
  return {
    key: `row-${rowSeq}`,
    date,
    bookFile: book?.file ?? "",
    chapter: book?.chapters[0] ?? 1,
    startVerse: "",
    endVerse: "",
  };
}

function templateCardHtml(template: PlanTemplate, selected: boolean): string {
  return `<button type="button" class="plan-template-card${selected ? " is-selected" : ""}" data-plan-template="${attr(template.id)}" aria-pressed="${selected}">
    <span class="plan-template-top">
      <span class="plan-template-journey">${escapeHtml(template.journeyType)}</span>
      <span class="plan-template-check" aria-hidden="true">${selected ? icon("check", { size: 14 }) : ""}</span>
    </span>
    <span class="plan-template-name">${escapeHtml(template.name)}</span>
    <span class="plan-template-desc">${escapeHtml(template.description)}</span>
    <span class="plan-template-meta">
      <span class="plan-template-duration">${icon("event_note", { size: 14 })}<span>${template.durationDays} días</span></span>
    </span>
  </button>`;
}

function manualRowHtml(row: ManualRow, books: BookLike[], startDate: string, durationDays: number): string {
  const book = bookFor(books, row.bookFile) ?? books[0];
  const chapters = book?.chapters ?? [];
  const endDate = addDays(startDate, Math.max(0, Math.max(1, durationDays) - 1));
  const bookOptions = books
    .map((b) => `<option value="${attr(b.file)}"${b.file === book?.file ? " selected" : ""}>${escapeHtml(b.bookName)}</option>`)
    .join("");
  const chapterOptions = chapters
    .map((c) => `<option value="${c}"${c === row.chapter ? " selected" : ""}>Capítulo ${c}</option>`)
    .join("");
  return `<div class="plan-row" data-plan-row="${attr(row.key)}">
    <div class="plan-row-top">
      <label class="plan-field plan-field-grow"><span class="plan-label">Fecha</span><input class="plan-input" type="date" data-row-field="date" data-row="${attr(row.key)}" value="${attr(row.date)}" min="${attr(startDate)}" max="${attr(endDate)}" aria-label="Fecha de la lectura"></label>
      <button type="button" class="plan-icon-btn plan-icon-danger" data-plan-row-remove="${attr(row.key)}" aria-label="Quitar lectura" title="Quitar lectura">${icon("delete", { size: 20 })}</button>
    </div>
    <div class="plan-row-grid">
      <label class="plan-field"><span class="plan-label">Libro</span><select class="plan-input" data-row-field="bookFile" data-row="${attr(row.key)}" aria-label="Libro">${bookOptions}</select></label>
      <label class="plan-field"><span class="plan-label">Capítulo</span><select class="plan-input" data-row-field="chapter" data-row="${attr(row.key)}" aria-label="Capítulo">${chapterOptions}</select></label>
    </div>
    <div class="plan-row-grid plan-row-verses">
      <label class="plan-field"><span class="plan-label">Versículo inicial (opcional)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="176" placeholder="—" data-row-field="startVerse" data-row="${attr(row.key)}" value="${attr(row.startVerse)}" aria-label="Versículo inicial (opcional)"></label>
      <label class="plan-field"><span class="plan-label">Versículo final (opcional)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="176" placeholder="—" data-row-field="endVerse" data-row="${attr(row.key)}" value="${attr(row.endVerse)}" aria-label="Versículo final (opcional)"></label>
    </div>
  </div>`;
}

function createSheetHtml(d: CreateDraft, books: BookLike[]): string {
  const template = getPlanTemplate(d.templateId);
  const duration = d.mode === "template" ? (template?.durationDays ?? d.durationDays) : Math.max(1, Number(d.durationDays) || 1);
  const endDate = addDays(d.startDate, Math.max(0, duration - 1));
  const modeTabs = `<div class="plan-segment" role="tablist" aria-label="Modo de creación">
    <button type="button" class="plan-segment-btn${d.mode === "template" ? " is-active" : ""}" role="tab" aria-selected="${d.mode === "template"}" data-plan-mode="template">Plantilla</button>
    <button type="button" class="plan-segment-btn${d.mode === "manual" ? " is-active" : ""}" role="tab" aria-selected="${d.mode === "manual"}" data-plan-mode="manual">Personalizado</button>
  </div>`;
  const templates =
    d.mode === "template"
      ? `<div class="sheet-section-label plan-templates-label">Planes predefinidos</div>
         <div class="plan-templates" role="group" aria-label="Planes predefinidos">${PLAN_TEMPLATES.map((t) =>
           templateCardHtml(t, t.id === d.templateId)
         ).join("")}</div>`
      : "";
  const fields = `
    <label class="plan-field"><span class="plan-label">Nombre</span><input class="plan-input" type="text" maxlength="80" data-field="name" value="${attr(d.name)}" placeholder="Nombre del plan" aria-label="Nombre del plan"></label>
    <label class="plan-field"><span class="plan-label">Descripción (opcional)</span><input class="plan-input" type="text" maxlength="400" data-field="description" value="${attr(d.description)}" placeholder="¿Qué quieres leer?" aria-label="Descripción del plan"></label>
    <div class="plan-row-grid">
      <label class="plan-field"><span class="plan-label">Fecha de inicio</span><input class="plan-input" type="date" data-field="startDate" value="${attr(d.startDate)}" aria-label="Fecha de inicio"></label>
      ${
        d.mode === "manual"
          ? `<label class="plan-field"><span class="plan-label">Duración (días)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="1000" data-field="durationDays" value="${attr(String(d.durationDays))}" aria-label="Duración en días"></label>`
          : `<div class="plan-field"><span class="plan-label">Duración</span><div class="plan-readonly">${duration} días</div></div>`
      }
    </div>
    <div class="plan-range-hint">Del ${escapeHtml(formatDayLong(d.startDate))} al ${escapeHtml(formatDayLong(endDate))}</div>`;
  const manual =
    d.mode === "manual"
      ? `<div class="sheet-section-label">Lecturas programadas</div>
         <div class="plan-rows">${d.rows
           .map((r) => manualRowHtml(r, books, d.startDate, Math.max(1, Number(d.durationDays) || 1)))
           .join("")}</div>
         <button type="button" class="m3-btn btn-tonal plan-add-row" data-plan-row-add="1">${icon("add", { size: 18 })}<span>Añadir lectura</span></button>
         <p class="plan-hint">Puedes añadir varias lecturas el mismo día; cada una se marca por separado.</p>`
      : `<p class="plan-hint">Las lecturas se reparten automáticamente desde la fecha de inicio.</p>`;
  return `${modeTabs}
    ${templates}
    <div class="plan-form">${fields}${manual}</div>
    ${d.error ? `<div class="plan-error" role="alert">${escapeHtml(d.error)}</div>` : ""}
    <div class="plan-sheet-actions">
      <button type="button" class="m3-btn btn-text" data-plan-cancel="1">Cancelar</button>
      <button type="button" class="m3-btn btn-filled" data-plan-submit="1">Crear plan</button>
    </div>`;
}

function renderCreateSheet(books: BookLike[], scrollBottom = false): void {
  if (!createDraft) return;
  renderSheet("Nuevo plan de lectura", createSheetHtml(createDraft, books), createHandlers(books), { scrollBottom });
}

function updateRangeHint(mode: "template" | "manual", durationDays?: number): void {
  if (!createDraft) return;
  const hint = byId("sheet-body")?.querySelector<HTMLElement>(".plan-range-hint");
  if (!hint || !isValidDayKey(createDraft.startDate)) return;
  const template = getPlanTemplate(createDraft.templateId);
  const duration =
    mode === "template"
      ? (template?.durationDays ?? 30)
      : Math.max(1, Math.trunc(Number(durationDays ?? createDraft.durationDays) || 1));
  hint.textContent = `Del ${formatDayLong(createDraft.startDate)} al ${formatDayLong(addDays(createDraft.startDate, duration - 1))}`;
}

function createHandlers(books: BookLike[]): SheetHandlers {
  const click = (e: MouseEvent) => {
    const target = e.target as Element;
    if (!createDraft) return;
    if (target.closest("[data-plan-cancel]")) {
      closeSheet();
      return;
    }
    const modeBtn = target.closest<HTMLElement>("[data-plan-mode]");
    if (modeBtn) {
      const mode = modeBtn.getAttribute("data-plan-mode") as "template" | "manual";
      if (mode && mode !== createDraft.mode) {
        createDraft.mode = mode;
        createDraft.error = "";
        if (mode === "manual") {
          if (createDraft.rows.length === 0) createDraft.rows.push(defaultRow(books, createDraft.startDate));
          if (PLAN_TEMPLATES.some((p) => p.name === createDraft?.name)) {
            createDraft.name = "";
            createDraft.description = "";
          }
          createDraft.durationDays = Math.max(1, Math.trunc(Number(createDraft.durationDays) || 30));
        } else {
          const tpl = getPlanTemplate(createDraft.templateId) ?? PLAN_TEMPLATES[0];
          createDraft.templateId = tpl.id;
          createDraft.name = tpl.name;
          createDraft.description = tpl.description;
          createDraft.durationDays = tpl.durationDays;
        }
        renderCreateSheet(books);
      }
      return;
    }
    const tplBtn = target.closest<HTMLElement>("[data-plan-template]");
    if (tplBtn) {
      const tpl = getPlanTemplate(tplBtn.getAttribute("data-plan-template") || "");
      if (tpl) {
        createDraft.templateId = tpl.id;
        createDraft.name = tpl.name;
        createDraft.description = tpl.description;
        createDraft.durationDays = tpl.durationDays;
        createDraft.error = "";
        renderCreateSheet(books);
      }
      return;
    }
    if (target.closest("[data-plan-row-add]")) {
      const date = isValidDayKey(createDraft.startDate) ? createDraft.startDate : todayKey();
      createDraft.rows.push(defaultRow(books, date));
      renderCreateSheet(books, true);
      return;
    }
    const removeBtn = target.closest<HTMLElement>("[data-plan-row-remove]");
    if (removeBtn) {
      const key = removeBtn.getAttribute("data-plan-row-remove");
      createDraft.rows = createDraft.rows.filter((r) => r.key !== key);
      renderCreateSheet(books);
      return;
    }
    if (target.closest("[data-plan-submit]")) {
      void submitCreate(books);
    }
  };
  const input = (e: Event) => {
    if (!createDraft) return;
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    const field = target.getAttribute("data-field");
    if (field === "name") {
      createDraft.name = target.value;
      return;
    }
    if (field === "description") {
      createDraft.description = target.value;
      return;
    }
    if (field === "startDate") {
      createDraft.startDate = target.value;
      updateRangeHint(createDraft.mode);
      return;
    }
    if (field === "durationDays") {
      createDraft.durationDays = Number(target.value);
      updateRangeHint(createDraft.mode, createDraft.durationDays);
      return;
    }
    const rowKey = target.getAttribute("data-row");
    const rowField = target.getAttribute("data-row-field");
    if (!rowKey || !rowField) return;
    const row = createDraft.rows.find((r) => r.key === rowKey);
    if (!row) return;
    if (rowField === "date") {
      row.date = target.value;
      return;
    }
    if (rowField === "bookFile") {
      row.bookFile = target.value;
      const book = bookFor(books, row.bookFile);
      row.chapter = book?.chapters[0] ?? 1;
      renderCreateSheet(books);
      return;
    }
    if (rowField === "chapter") {
      row.chapter = Number(target.value);
      return;
    }
    if (rowField === "startVerse") {
      row.startVerse = target.value;
      return;
    }
    if (rowField === "endVerse") {
      row.endVerse = target.value;
    }
  };
  return { click, input };
}

async function submitCreate(books: BookLike[]): Promise<void> {
  const draft = createDraft;
  if (!draft) return;
  draft.error = "";
  const template = draft.mode === "template" ? getPlanTemplate(draft.templateId) : undefined;
  const input: PlanScheduleInput = {
    name: draft.name,
    description: draft.description,
    startDate: draft.startDate,
    durationDays: template ? template.durationDays : Number(draft.durationDays),
    templateId: template?.id,
    passages:
      draft.mode === "manual"
        ? draft.rows.map((r) => ({
            date: r.date,
            bookFile: r.bookFile,
            bookName: bookFor(books, r.bookFile)?.bookName,
            chapter: Number(r.chapter),
            startVerse: parseOptVerse(r.startVerse),
            endVerse: parseOptVerse(r.endVerse),
          }))
        : undefined,
  };
  try {
    const { plan } = await createPlan(input, books);
    createDraft = null;
    closeSheet();
    openPlanDetailFromSheet(plan.id, "readings");
  } catch (err) {
    draft.error = errorText(err, "No se pudo crear el plan.");
    renderCreateSheet(books);
  }
}

export async function openCreatePlanSheet(opts: { templateId?: string } = {}): Promise<void> {
  const books = await loadBooks();
  if (books.length === 0) {
    openSheetView(
      "Nuevo plan de lectura",
      `<p class="sheet-placeholder">No se pudo cargar el índice de libros. Comprueba la conexión o inténtalo de nuevo.</p>
       <div class="plan-sheet-actions"><button type="button" class="m3-btn btn-tonal" data-plan-cancel="1">Cerrar</button></div>`,
      {
        click: (e) => {
          if ((e.target as Element).closest("[data-plan-cancel]")) closeSheet();
        },
      },
      { size: "compact" }
    );
    return;
  }
  const template = opts.templateId ? getPlanTemplate(opts.templateId) : undefined;
  const first = template ?? PLAN_TEMPLATES[0];
  const startDate = todayKey();
  createDraft = {
    mode: "template",
    templateId: first.id,
    name: first.name,
    description: first.description,
    startDate,
    durationDays: first.durationDays,
    rows: [defaultRow(books, startDate)],
    error: "",
  };
  renderCreateSheet(books);
}

/* ---------- Editar plan ---------- */

interface EditDraft {
  planId: string;
  name: string;
  description: string;
  startDate: string;
  durationDays: number;
  error: string;
}

let editDraft: EditDraft | null = null;

function editSheetHtml(d: EditDraft): string {
  const duration = Math.max(1, Math.trunc(Number(d.durationDays) || 1));
  const endDate = addDays(d.startDate, duration - 1);
  return `<div class="plan-form">
    <label class="plan-field"><span class="plan-label">Nombre</span><input class="plan-input" type="text" maxlength="80" data-edit-field="name" value="${attr(d.name)}" aria-label="Nombre del plan"></label>
    <label class="plan-field"><span class="plan-label">Descripción (opcional)</span><input class="plan-input" type="text" maxlength="400" data-edit-field="description" value="${attr(d.description)}" placeholder="¿Qué quieres leer?" aria-label="Descripción del plan"></label>
    <div class="plan-row-grid">
      <label class="plan-field"><span class="plan-label">Fecha de inicio</span><input class="plan-input" type="date" data-edit-field="startDate" value="${attr(d.startDate)}" aria-label="Fecha de inicio"></label>
      <label class="plan-field"><span class="plan-label">Duración (días)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="1000" data-edit-field="durationDays" value="${attr(String(d.durationDays))}" aria-label="Duración en días"></label>
    </div>
    <div class="plan-range-hint">Del ${escapeHtml(formatDayLong(d.startDate))} al ${escapeHtml(formatDayLong(endDate))}</div>
    <p class="plan-hint">Cambiar la fecha de inicio desplaza todas las lecturas del plan. Cambiar la duración no mueve las lecturas ya programadas.</p>
    ${d.error ? `<div class="plan-error" role="alert">${escapeHtml(d.error)}</div>` : ""}
    <div class="plan-sheet-actions">
      <button type="button" class="m3-btn btn-text" data-edit-cancel="1">Cancelar</button>
      <button type="button" class="m3-btn btn-filled" data-edit-save="1">Guardar cambios</button>
    </div>
  </div>`;
}

function renderEditSheet(): void {
  if (!editDraft) return;
  renderSheet("Editar plan", editSheetHtml(editDraft), {
    click: (e) => {
      const target = e.target as Element;
      if (!editDraft) return;
      if (target.closest("[data-edit-cancel]")) {
        closeSheet();
        return;
      }
      if (target.closest("[data-edit-save]")) void saveEditPlan();
    },
    input: (e) => {
      if (!editDraft) return;
      const target = e.target as HTMLInputElement;
      const field = target.getAttribute("data-edit-field");
      if (field === "name") editDraft.name = target.value;
      else if (field === "description") editDraft.description = target.value;
      else if (field === "startDate") {
        editDraft.startDate = target.value;
        if (isValidDayKey(editDraft.startDate)) {
          const hint = byId("sheet-body")?.querySelector<HTMLElement>(".plan-range-hint");
          const duration = Math.max(1, Math.trunc(Number(editDraft.durationDays) || 1));
          if (hint) hint.textContent = `Del ${formatDayLong(editDraft.startDate)} al ${formatDayLong(addDays(editDraft.startDate, duration - 1))}`;
        }
      } else if (field === "durationDays") {
        editDraft.durationDays = Number(target.value);
        if (isValidDayKey(editDraft.startDate)) {
          const hint = byId("sheet-body")?.querySelector<HTMLElement>(".plan-range-hint");
          const duration = Math.max(1, Math.trunc(Number(editDraft.durationDays) || 1));
          if (hint) hint.textContent = `Del ${formatDayLong(editDraft.startDate)} al ${formatDayLong(addDays(editDraft.startDate, duration - 1))}`;
        }
      }
    },
  });
}

async function saveEditPlan(): Promise<void> {
  const draft = editDraft;
  if (!draft) return;
  draft.error = "";
  try {
    const updated = await updatePlan(draft.planId, {
      name: draft.name,
      description: draft.description,
      startDate: draft.startDate,
      durationDays: Number(draft.durationDays),
    });
    if (!updated) throw new Error("El plan ya no existe.");
    editDraft = null;
    closeSheet();
    refreshPlansView();
  } catch (err) {
    draft.error = errorText(err, "No se pudo guardar el plan.");
    renderEditSheet();
  }
}

export function openEditPlanSheet(planId: string): void {
  const plan = getPlan(planId);
  if (!plan) return;
  editDraft = {
    planId,
    name: plan.name,
    description: plan.description,
    startDate: plan.startDate,
    durationDays: plan.durationDays,
    error: "",
  };
  renderEditSheet();
}

/* ---------- Añadir / editar lectura ---------- */

interface ReadingDraft {
  planId: string;
  itemId: string | null;
  date: string;
  bookFile: string;
  chapter: number;
  startVerse: string;
  endVerse: string;
  error: string;
}

let readingDraft: ReadingDraft | null = null;

function readingSheetHtml(d: ReadingDraft, plan: ReadingPlan, books: BookLike[]): string {
  const book = bookFor(books, d.bookFile) ?? books[0];
  const chapters = book?.chapters ?? [];
  const bookOptions = books
    .map((b) => `<option value="${attr(b.file)}"${b.file === book?.file ? " selected" : ""}>${escapeHtml(b.bookName)}</option>`)
    .join("");
  const chapterOptions = chapters
    .map((c) => `<option value="${c}"${c === d.chapter ? " selected" : ""}>Capítulo ${c}</option>`)
    .join("");
  const preview = book ? passageLabel(book.bookName, d.chapter, parseOptVerse(d.startVerse) || null, parseOptVerse(d.endVerse) || null) : "";
  return `<div class="plan-form">
    <label class="plan-field"><span class="plan-label">Fecha</span><input class="plan-input" type="date" data-reading-field="date" value="${attr(d.date)}" min="${attr(plan.startDate)}" max="${attr(planEndDate(plan))}" aria-label="Fecha de la lectura"></label>
    <div class="plan-row-grid">
      <label class="plan-field"><span class="plan-label">Libro</span><select class="plan-input" data-reading-field="bookFile" aria-label="Libro">${bookOptions}</select></label>
      <label class="plan-field"><span class="plan-label">Capítulo</span><select class="plan-input" data-reading-field="chapter" aria-label="Capítulo">${chapterOptions}</select></label>
    </div>
    <div class="plan-row-grid">
      <label class="plan-field"><span class="plan-label">Versículo inicial (opcional)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="176" placeholder="—" data-reading-field="startVerse" value="${attr(d.startVerse)}" aria-label="Versículo inicial (opcional)"></label>
      <label class="plan-field"><span class="plan-label">Versículo final (opcional)</span><input class="plan-input" type="number" inputmode="numeric" min="1" max="176" placeholder="—" data-reading-field="endVerse" value="${attr(d.endVerse)}" aria-label="Versículo final (opcional)"></label>
    </div>
    <div class="plan-range-hint">${preview ? `Pasaje: ${escapeHtml(preview)}` : "Capítulo completo"}</div>
    ${d.error ? `<div class="plan-error" role="alert">${escapeHtml(d.error)}</div>` : ""}
    <div class="plan-sheet-actions">
      ${d.itemId ? `<button type="button" class="m3-btn btn-text plan-action-danger" data-reading-delete="1">Eliminar</button>` : ""}
      <span class="plan-actions-spacer"></span>
      <button type="button" class="m3-btn btn-text" data-reading-cancel="1">Cancelar</button>
      <button type="button" class="m3-btn btn-filled" data-reading-save="1">${d.itemId ? "Guardar" : "Añadir lectura"}</button>
    </div>
  </div>`;
}

function renderReadingSheet(books: BookLike[]): void {
  const d = readingDraft;
  if (!d) return;
  const plan = getPlan(d.planId);
  if (!plan) {
    closeSheet();
    return;
  }
  renderSheet(d.itemId ? "Editar lectura" : "Añadir lectura", readingSheetHtml(d, plan, books), {
    click: (e) => {
      const target = e.target as Element;
      if (!readingDraft) return;
      if (target.closest("[data-reading-cancel]")) {
        closeSheet();
        return;
      }
      if (target.closest("[data-reading-save]")) {
        void submitReading(books);
        return;
      }
      if (target.closest("[data-reading-delete]")) {
        const item = readingDraft.itemId ? getPlanItem(readingDraft.itemId) : undefined;
        if (!item) return;
        const itemId = item.id;
        openConfirmSheet({
          title: "Eliminar lectura",
          message: `¿Eliminar "${item.label}" del plan?`,
          confirmLabel: "Eliminar",
          danger: true,
          onConfirm: async () => {
            await deletePlanItem(itemId);
            refreshPlansView();
          },
        });
      }
    },
    input: (e) => {
      if (!readingDraft) return;
      const target = e.target as HTMLInputElement | HTMLSelectElement;
      const field = target.getAttribute("data-reading-field");
      if (!field) return;
      if (field === "date") {
        readingDraft.date = target.value;
        return;
      }
      if (field === "bookFile") {
        readingDraft.bookFile = target.value;
        const book = bookFor(books, readingDraft.bookFile);
        readingDraft.chapter = book?.chapters[0] ?? 1;
        renderReadingSheet(books);
        return;
      }
      if (field === "chapter") {
        readingDraft.chapter = Number(target.value);
        const hint = byId("sheet-body")?.querySelector<HTMLElement>(".plan-range-hint");
        const book = bookFor(books, readingDraft.bookFile);
        if (hint && book) {
          const preview = passageLabel(book.bookName, readingDraft.chapter, parseOptVerse(readingDraft.startVerse) || null, parseOptVerse(readingDraft.endVerse) || null);
          hint.textContent = `Pasaje: ${preview}`;
        }
        return;
      }
      if (field === "startVerse") {
        readingDraft.startVerse = target.value;
        return;
      }
      if (field === "endVerse") {
        readingDraft.endVerse = target.value;
      }
    },
  });
}

async function submitReading(books: BookLike[]): Promise<void> {
  const draft = readingDraft;
  if (!draft) return;
  draft.error = "";
  const book = bookFor(books, draft.bookFile);
  const payload = {
    date: draft.date,
    bookFile: draft.bookFile,
    bookName: book?.bookName ?? draft.bookFile,
    chapter: Number(draft.chapter),
    startVerse: parseOptVerse(draft.startVerse),
    endVerse: parseOptVerse(draft.endVerse),
  };
  try {
    if (draft.itemId) await updatePlanItem(draft.itemId, payload, books);
    else await addPlanItem(draft.planId, payload, books);
    readingDraft = null;
    closeSheet();
    refreshPlansView();
  } catch (err) {
    draft.error = errorText(err, "No se pudo guardar la lectura.");
    renderReadingSheet(books);
  }
}

export async function openReadingSheet(
  planId: string,
  opts: { itemId?: string; date?: string } = {}
): Promise<void> {
  const plan = getPlan(planId);
  if (!plan) return;
  const books = await loadBooks();
  if (books.length === 0) {
    openSheetView(
      "Lectura del plan",
      `<p class="sheet-placeholder">No se pudo cargar el índice de libros. Comprueba la conexión o inténtalo de nuevo.</p>
       <div class="plan-sheet-actions"><button type="button" class="m3-btn btn-tonal" data-reading-cancel="1">Cerrar</button></div>`,
      {
        click: (e) => {
          if ((e.target as Element).closest("[data-reading-cancel]")) closeSheet();
        },
      },
      { size: "compact" }
    );
    return;
  }
  const existing = opts.itemId ? getPlanItem(opts.itemId) : undefined;
  const book = existing ? bookFor(books, existing.bookFile) : books[0];
  const date =
    opts.date && isValidDayKey(opts.date)
      ? opts.date
      : existing?.date ?? defaultReadingDate(plan);
  readingDraft = {
    planId,
    itemId: existing?.id ?? null,
    date,
    bookFile: existing?.bookFile ?? book?.file ?? books[0].file,
    chapter: existing?.chapter ?? book?.chapters[0] ?? 1,
    startVerse: existing?.startVerse != null ? String(existing.startVerse) : "",
    endVerse: existing?.endVerse != null ? String(existing.endVerse) : "",
    error: "",
  };
  renderReadingSheet(books);
}

/* ---------- Detalle de un día del calendario ---------- */

function readPassageFromSheet(item: ReadingPlanItem): void {
  closeSheet();
  unwindPlansLayers();
  if (hasAction("reading:open")) void runAction("reading:open", item.bookFile, item.chapter, item.startVerse ?? null);
}

async function renderDaySheet(planId: string, date: string): Promise<void> {
  const plan = getPlan(planId);
  if (!plan) return;
  const today = todayKey();
  const [year, month] = date.split("-").map(Number);
  let day: MonthDay | null = null;
  try {
    const view = await getMonthViewFor(year, month - 1, planId, today);
    for (const week of view.weeks) {
      for (const cell of week) {
        if (cell && cell.date === date) day = cell;
      }
    }
  } catch (err) {
    console.error(err);
  }
  const items = day?.items ?? listPlanItems(planId).filter((i) => i.date === date);
  const status =
    day?.status ??
    (items.length === 0
      ? "none"
      : items.every((i) => i.status === "done")
        ? "done"
        : date < today && plan.status === "active"
          ? "overdue"
          : "pending");
  const activity = day?.activity ?? { readingMs: 0, studyMs: 0, sessions: 0, hasActivity: false };
  const rows =
    items.length > 0
      ? items
          .map((item) => readingRowHtml(item, { showDate: false, showStatus: false, planStatus: plan.status, today }))
          .join("")
      : `<p class="plan-empty-inline">No hay lecturas programadas para este día.</p>`;
  const activityHtml = activity.hasActivity
    ? `<div class="day-activity-stats">
         <div class="day-activity-stat"><span class="day-activity-num">${escapeHtml(formatDurationMs(activity.readingMs))}</span><span class="day-activity-label">Lectura estimada</span></div>
         <div class="day-activity-stat"><span class="day-activity-num">${escapeHtml(formatDurationMs(activity.studyMs))}</span><span class="day-activity-label">Estudio</span></div>
         <div class="day-activity-stat"><span class="day-activity-num">${activity.sessions}</span><span class="day-activity-label">${activity.sessions === 1 ? "Sesión" : "Sesiones"}</span></div>
       </div>
       <p class="plan-hint">Actividad registrada por el detector local (estimación). No modifica el cumplimiento del plan.</p>`
    : `<p class="plan-empty-inline">Sin actividad lectora registrada por el detector este día.</p>`;
  const html = `<div class="day-sheet" data-day-sheet="${attr(date)}" data-day-plan="${attr(planId)}">
    <div class="day-sheet-head">
      <span class="plan-badge plan-badge-${status}">${escapeHtml(dayStatusLabel(status))}</span>
      <span class="day-sheet-weekday">${escapeHtml(formatDayWithWeekday(date))}</span>
    </div>
    <div class="sheet-section-label">Cumplimiento del plan</div>
    ${day && day.total > 0 ? `<div class="day-sheet-count">${day.done} de ${day.total} lecturas completadas</div>` : ""}
    <div class="reading-list">${rows}</div>
    <button type="button" class="m3-btn btn-tonal plan-add-row" data-day-add="${attr(date)}">${icon("add", { size: 18 })}<span>Añadir lectura a este día</span></button>
    <div class="sheet-section-label">Actividad lectora real (detector)</div>
    ${activityHtml}
  </div>`;
  renderSheet(formatDayLong(date), html, {
    click: (e) => {
      const target = e.target as Element;
      const toggle = target.closest<HTMLElement>("[data-reading-toggle]");
      if (toggle) {
        const id = toggle.getAttribute("data-reading-toggle") || "";
        void togglePlanItem(id)
          .then(() => {
            refreshPlansView();
            return renderDaySheet(planId, date);
          })
          .catch((err) => console.error(err));
        return;
      }
      const read = target.closest<HTMLElement>("[data-reading-read]");
      if (read) {
        const item = getPlanItem(read.getAttribute("data-reading-read") || "");
        if (item) readPassageFromSheet(item);
        return;
      }
      const edit = target.closest<HTMLElement>("[data-reading-edit]");
      if (edit) {
        void openReadingSheet(planId, { itemId: edit.getAttribute("data-reading-edit") || undefined });
        return;
      }
      const del = target.closest<HTMLElement>("[data-reading-delete]");
      if (del) {
        const item = getPlanItem(del.getAttribute("data-reading-delete") || "");
        if (!item) return;
        openConfirmSheet({
          title: "Eliminar lectura",
          message: `¿Eliminar "${item.label}" del plan?`,
          confirmLabel: "Eliminar",
          danger: true,
          onConfirm: async () => {
            await deletePlanItem(item.id);
            refreshPlansView();
          },
        });
        return;
      }
      if (target.closest("[data-day-add]")) {
        void openReadingSheet(planId, { date });
      }
    },
  });
}

export async function openDaySheet(planId: string, date: string): Promise<void> {
  if (!isValidDayKey(date)) return;
  await renderDaySheet(planId, date);
}
