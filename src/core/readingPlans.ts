/**
 * Modelo puro de planes de lectura: fechas locales, programación de lecturas,
 * progreso, plantillas y vista mensual del calendario.
 *
 * Sin DOM ni IndexedDB: todo se puede probar en node. Las claves de día son
 * siempre locales "YYYY-MM-DD" (nunca UTC). La detección automática del lector
 * nunca completa una lectura: solo el toggle manual marca `status = "done"`.
 */

export type PlanStatus = "active" | "paused" | "completed";
export type PlanItemStatus = "pending" | "done";

export interface ReadingPlan {
  id: string;
  name: string;
  description: string;
  startDate: string;
  durationDays: number;
  status: PlanStatus;
  createdAt: string;
  updatedAt: string;
  templateId?: string;
}

export interface ReadingPlanItem {
  id: string;
  planId: string;
  date: string;
  order: number;
  bookFile: string;
  bookName: string;
  chapter: number;
  startVerse: number | null;
  endVerse: number | null;
  label: string;
  status: PlanItemStatus;
  completedAt: number | null;
  completedManually: boolean;
  updatedAt: string;
}

/** Índice de libros de RV1909 (misma forma que `BookEntry` de `app/data.ts`). */
export interface BookLike {
  file: string;
  bookName: string;
  chapters: number[];
}

export interface ActivityDay {
  readingMs?: number;
  studyMs?: number;
  sessions?: number;
}

export interface PlanPassageInput {
  date?: string;
  day?: number;
  bookFile: string;
  bookName?: string;
  chapter: number;
  startVerse?: number | null;
  endVerse?: number | null;
}

export interface PlanScheduleInput {
  name: string;
  description?: string;
  startDate: string;
  durationDays: number;
  templateId?: string;
  passages?: PlanPassageInput[];
}

export interface PlanProgress {
  total: number;
  done: number;
  pending: number;
  overdue: number;
  percent: number;
  todayTotal: number;
  todayDone: number;
  nextPending: ReadingPlanItem | null;
  nextOverdue: ReadingPlanItem | null;
}

export type DayStatus = "none" | "done" | "partial" | "pending" | "overdue";

export interface MonthDay {
  date: string;
  day: number;
  total: number;
  done: number;
  pending: number;
  overdue: number;
  status: DayStatus;
  isToday: boolean;
  items: ReadingPlanItem[];
  activity: {
    readingMs: number;
    studyMs: number;
    sessions: number;
    hasActivity: boolean;
  };
}

export interface MonthView {
  year: number;
  month: number;
  label: string;
  weeks: (MonthDay | null)[][];
  planDays: number;
  activityDays: number;
}

export interface HomePlanSummary {
  activePlan: ReadingPlan | null;
  pausedPlan: ReadingPlan | null;
  completedCount: number;
  done: number;
  total: number;
  percent: number;
  overdueCount: number;
  todayTotal: number;
  todayDone: number;
  nextItem: ReadingPlanItem | null;
}

export interface PlanTemplate {
  id: string;
  name: string;
  description: string;
  durationDays: number;
  journeyType: string;
  build: (books: BookLike[], startDate: string) => PlanPassageInput[];
}

export const MAX_DURATION_DAYS = 1000;
export const MAX_PLAN_NAME = 80;
export const MAX_PLAN_DESCRIPTION = 400;
export const MAX_PLAN_ITEMS = 2000;

/* ---------- Fechas locales (YYYY-MM-DD) ---------- */

const DAY_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Clave local "YYYY-MM-DD" de una fecha (mismo criterio que `dayKey` de `app/prefs.ts`). */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function todayKey(now: Date = new Date()): string {
  return dayKey(now);
}

/** Valida una clave "YYYY-MM-DD" y que exista como fecha real local. */
export function isValidDayKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DAY_KEY_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/** Fecha local a medianoche de una clave válida (o null). */
export function parseDayKey(key: string): Date | null {
  if (!isValidDayKey(key)) return null;
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Suma (o resta) días a una clave local sin pasar por UTC. */
export function addDays(key: string, days: number): string {
  const base = parseDayKey(key);
  if (!base) return key;
  const delta = Math.trunc(days);
  return dayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta));
}

/** Diferencia en días entre dos claves locales: `b - a`. */
export function diffDays(a: string, b: string): number {
  const da = parseDayKey(a);
  const db = parseDayKey(b);
  if (!da || !db) return 0;
  const utcA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const utcB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((utcB - utcA) / 86400000);
}

const MONTH_NAMES = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

const WEEKDAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export function formatMonthLabel(year: number, month: number): string {
  const name = MONTH_NAMES[((month % 12) + 12) % 12] || "";
  const label = `${name} ${year}`;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatDayLong(key: string): string {
  const d = parseDayKey(key);
  if (!d) return key;
  return `${d.getDate()} de ${MONTH_NAMES[d.getMonth()]} de ${d.getFullYear()}`;
}

export function formatDayShort(key: string): string {
  const d = parseDayKey(key);
  if (!d) return key;
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}`;
}

export function formatDayWithWeekday(key: string): string {
  const d = parseDayKey(key);
  if (!d) return key;
  const text = `${WEEKDAY_NAMES[d.getDay()]}, ${formatDayLong(key)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Matriz mensual con semanas de lunes a domingo. Cada celda es la clave local
 * del día o null en los huecos de relleno al principio/final del mes.
 * `month` es 0-11 (convención de `Date`).
 */
export function monthMatrix(year: number, month: number, firstDayOfWeek: 0 | 1 = 1): (string | null)[][] {
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (first.getDay() - firstDayOfWeek + 7) % 7;
  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) cells.push(dayKey(new Date(year, month, day)));
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/* ---------- Identificadores y etiquetas ---------- */

let idSeq = 0;

function uniqueId(prefix: string): string {
  idSeq = (idSeq + 1) % 1000000;
  const time = Date.now().toString(36);
  const seq = idSeq.toString(36);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}-${time}-${seq}-${rand}`;
}

export function newPlanId(): string {
  return uniqueId("plan");
}

export function newPlanItemId(): string {
  return uniqueId("item");
}

export function passageLabel(
  bookName: string,
  chapter: number,
  startVerse?: number | null,
  endVerse?: number | null
): string {
  const book = String(bookName || "").trim() || "Pasaje";
  let label = `${book} ${chapter}`;
  if (startVerse != null && endVerse != null && endVerse !== startVerse) label += `:${startVerse}-${endVerse}`;
  else if (startVerse != null) label += `:${startVerse}`;
  return label;
}

/* ---------- Normalización defensiva ---------- */

function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

function normalizePositiveInt(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const int = Math.trunc(n);
  return int >= 1 ? int : null;
}

function normalizeStatus(value: unknown): PlanStatus {
  return value === "paused" || value === "completed" || value === "active" ? value : "active";
}

export function normalizePlan(raw: unknown): ReadingPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const id = typeof data.id === "string" ? data.id.trim() : "";
  const name = typeof data.name === "string" ? data.name.trim() : "";
  if (!id || !name) return null;
  if (!isValidDayKey(data.startDate)) return null;
  const duration = normalizePositiveInt(data.durationDays);
  if (duration === null) return null;
  const created = typeof data.createdAt === "string" && data.createdAt ? data.createdAt : nowIso();
  const updated = typeof data.updatedAt === "string" && data.updatedAt ? data.updatedAt : created;
  const plan: ReadingPlan = {
    id,
    name: name.slice(0, MAX_PLAN_NAME),
    description: typeof data.description === "string" ? data.description.trim().slice(0, MAX_PLAN_DESCRIPTION) : "",
    startDate: data.startDate,
    durationDays: Math.min(MAX_DURATION_DAYS, duration),
    status: normalizeStatus(data.status),
    createdAt: created,
    updatedAt: updated,
  };
  if (typeof data.templateId === "string" && data.templateId) plan.templateId = data.templateId;
  return plan;
}

export function normalizePlanItem(raw: unknown): ReadingPlanItem | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  const id = typeof data.id === "string" ? data.id.trim() : "";
  const planId = typeof data.planId === "string" ? data.planId.trim() : "";
  if (!id || !planId) return null;
  if (!isValidDayKey(data.date)) return null;
  const bookFile = typeof data.bookFile === "string" ? data.bookFile.trim() : "";
  const chapter = normalizePositiveInt(data.chapter);
  if (!bookFile || chapter === null) return null;
  const bookName =
    typeof data.bookName === "string" && data.bookName.trim() ? data.bookName.trim() : bookFile;
  const startVerse = normalizePositiveInt(data.startVerse);
  const endVerseRaw = normalizePositiveInt(data.endVerse);
  const endVerse = startVerse !== null && endVerseRaw !== null && endVerseRaw < startVerse ? startVerse : endVerseRaw;
  const orderRaw = typeof data.order === "number" && Number.isFinite(data.order) ? Math.trunc(data.order) : 0;
  const done = data.status === "done";
  const label =
    typeof data.label === "string" && data.label.trim()
      ? data.label.trim()
      : passageLabel(bookName, chapter, startVerse, endVerse);
  return {
    id,
    planId,
    date: data.date,
    order: orderRaw >= 0 ? orderRaw : 0,
    bookFile,
    bookName,
    chapter,
    startVerse,
    endVerse,
    label,
    status: done ? "done" : "pending",
    completedAt: done && typeof data.completedAt === "number" && Number.isFinite(data.completedAt) ? data.completedAt : null,
    completedManually: done ? data.completedManually !== false : false,
    updatedAt: typeof data.updatedAt === "string" && data.updatedAt ? data.updatedAt : nowIso(),
  };
}

/* ---------- Validación ---------- */

function validatePassage(
  passage: PlanPassageInput,
  books: BookLike[],
  index: number,
  durationDays: number,
  manualDateRequired: boolean
): string[] {
  const errors: string[] = [];
  const prefix = `Lectura ${index + 1}: `;
  const bookFile = typeof passage.bookFile === "string" ? passage.bookFile.trim() : "";
  if (!bookFile) {
    errors.push(`${prefix}falta el libro.`);
    return errors;
  }
  const book = books.find((b) => b.file === bookFile);
  if (books.length > 0 && !book) errors.push(`${prefix}el libro seleccionado no existe.`);
  const chapter = normalizePositiveInt(passage.chapter);
  if (chapter === null) errors.push(`${prefix}el capítulo no es válido.`);
  else if (book && !book.chapters.includes(chapter)) {
    errors.push(`${prefix}el capítulo ${chapter} no existe en ${book.bookName}.`);
  }
  const startVerse = passage.startVerse ?? null;
  const endVerse = passage.endVerse ?? null;
  if (startVerse !== null) {
    if (normalizePositiveInt(startVerse) === null) errors.push(`${prefix}el versículo inicial no es válido.`);
  }
  if (endVerse !== null) {
    if (normalizePositiveInt(endVerse) === null) errors.push(`${prefix}el versículo final no es válido.`);
  }
  if (
    startVerse !== null &&
    endVerse !== null &&
    normalizePositiveInt(startVerse) !== null &&
    normalizePositiveInt(endVerse) !== null &&
    Number(endVerse) < Number(startVerse)
  ) {
    errors.push(`${prefix}el versículo final no puede ser menor que el inicial.`);
  }
  if (passage.date !== undefined && passage.date !== null && String(passage.date) !== "") {
    if (!isValidDayKey(passage.date)) errors.push(`${prefix}la fecha no es válida.`);
  } else if (manualDateRequired) {
    const day = passage.day;
    if (typeof day !== "number" || !Number.isFinite(day) || Math.trunc(day) < 0 || Math.trunc(day) >= durationDays) {
      errors.push(`${prefix}el día debe estar dentro de la duración del plan.`);
    }
  }
  return errors;
}

/** Devuelve la lista de errores en español (vacía si el plan es válido). */
export function validatePlanInput(input: PlanScheduleInput, books: BookLike[] = []): string[] {
  const errors: string[] = [];
  if (!input || typeof input !== "object") return ["Datos del plan no válidos."];
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) errors.push("El nombre del plan es obligatorio.");
  else if (name.length > MAX_PLAN_NAME) errors.push(`El nombre no puede superar ${MAX_PLAN_NAME} caracteres.`);
  if (typeof input.description === "string" && input.description.trim().length > MAX_PLAN_DESCRIPTION) {
    errors.push(`La descripción no puede superar ${MAX_PLAN_DESCRIPTION} caracteres.`);
  }
  if (!isValidDayKey(input.startDate)) errors.push("La fecha de inicio no es válida.");

  const template = input.templateId ? getPlanTemplate(input.templateId) : undefined;
  if (input.templateId && !template) errors.push("La plantilla seleccionada no existe.");

  if (template) {
    if (books.length === 0) errors.push("No se pudo cargar el índice de libros para generar la plantilla.");
    else {
      const drafts = template.build(books, isValidDayKey(input.startDate) ? input.startDate : todayKey());
      if (drafts.length === 0) errors.push("La plantilla no genera lecturas con el índice de libros actual.");
      if (drafts.length > MAX_PLAN_ITEMS) errors.push("La plantilla genera demasiadas lecturas.");
    }
    return errors;
  }

  const duration = normalizePositiveInt(input.durationDays);
  if (duration === null) errors.push("La duración debe ser de al menos 1 día.");
  else if (duration > MAX_DURATION_DAYS) errors.push(`La duración no puede superar ${MAX_DURATION_DAYS} días.`);

  const passages = Array.isArray(input.passages) ? input.passages : [];
  if (passages.length === 0) errors.push("Añade al menos una lectura al plan.");
  else if (passages.length > MAX_PLAN_ITEMS) errors.push(`El plan no puede superar ${MAX_PLAN_ITEMS} lecturas.`);
  else {
    const days = duration ?? MAX_DURATION_DAYS;
    passages.forEach((p, i) => errors.push(...validatePassage(p, books, i, days, true)));
  }
  return errors;
}

/* ---------- Plantillas ---------- */

function chaptersOfBooks(books: BookLike[], files: string[]): PlanPassageInput[] {
  const out: PlanPassageInput[] = [];
  for (const file of files) {
    const book = books.find((b) => b.file === file);
    if (!book) continue;
    for (const chapter of book.chapters) {
      out.push({ bookFile: book.file, bookName: book.bookName, chapter });
    }
  }
  return out;
}

function distributeByDay(chapters: PlanPassageInput[], durationDays: number): PlanPassageInput[] {
  const total = chapters.length;
  const days = Math.max(1, Math.trunc(durationDays));
  const out: PlanPassageInput[] = [];
  for (let day = 0; day < days; day += 1) {
    const from = Math.floor((day * total) / days);
    const to = Math.floor(((day + 1) * total) / days);
    for (let i = from; i < to; i += 1) out.push({ ...chapters[i], day });
  }
  return out;
}

function templateFromBooks(
  id: string,
  name: string,
  description: string,
  durationDays: number,
  journeyType: string,
  files: string[]
): PlanTemplate {
  return {
    id,
    name,
    description,
    durationDays,
    journeyType,
    build: (books) => distributeByDay(chaptersOfBooks(books, files), durationDays),
  };
}

const EVANGELIOS_FILES = ["40", "41", "42", "43"];

/** Plantillas integradas: reciben el índice de libros y generan las lecturas por día. */
export const PLAN_TEMPLATES: PlanTemplate[] = [
  templateFromBooks(
    "evangelios-30",
    "Evangelios en 30 días",
    "Mateo, Marcos, Lucas y Juan repartidos a lo largo de 30 días.",
    30,
    "Recorrido por los Evangelios",
    EVANGELIOS_FILES
  ),
  templateFromBooks(
    "salmos-30",
    "Salmos en 30 días",
    "Los 150 salmos en cinco lecturas diarias durante un mes.",
    30,
    "Recorrido por los Salmos",
    ["19"]
  ),
  templateFromBooks(
    "proverbios-31",
    "Proverbios en 31 días",
    "Un proverbio al día durante un mes.",
    31,
    "Recorrido por Proverbios",
    ["20"]
  ),
  {
    id: "biblia-365",
    name: "Biblia en un año",
    description: "Los 66 libros de la Biblia repartidos en 365 días.",
    durationDays: 365,
    journeyType: "Recorrido completo",
    build: (books) => {
      const ordered = [...books].sort((a, b) => a.file.localeCompare(b.file, "en", { numeric: true }));
      const files = ordered.map((b) => b.file);
      return distributeByDay(chaptersOfBooks(ordered, files), 365);
    },
  },
];

export function getPlanTemplate(id: string): PlanTemplate | undefined {
  return PLAN_TEMPLATES.find((t) => t.id === id);
}

/* ---------- Construcción de plan y lecturas ---------- */

export interface BuiltPlan {
  plan: ReadingPlan;
  items: ReadingPlanItem[];
}

/**
 * Genera un plan y sus lecturas programadas (plantilla o pasajes manuales).
 * Lanza un Error con el primer error de validación si la entrada no es válida.
 */
export function buildPlanSchedule(
  input: PlanScheduleInput,
  books: BookLike[] = [],
  now: Date = new Date()
): BuiltPlan {
  const errors = validatePlanInput(input, books);
  if (errors.length > 0) throw new Error(errors[0]);
  const template = input.templateId ? getPlanTemplate(input.templateId) : undefined;
  const startDate = input.startDate;
  const durationDays = template ? template.durationDays : Math.trunc(Number(input.durationDays));
  const iso = now.toISOString();
  const planId = newPlanId();
  const plan: ReadingPlan = {
    id: planId,
    name: input.name.trim(),
    description: (input.description || "").trim(),
    startDate,
    durationDays,
    status: "active",
    createdAt: iso,
    updatedAt: iso,
  };
  if (template) plan.templateId = template.id;

  const rawDrafts: PlanPassageInput[] = template ? template.build(books, startDate) : input.passages || [];
  const drafts: PlanPassageInput[] = rawDrafts.map((p) => ({
    ...p,
    date: p.date && isValidDayKey(p.date) ? p.date : addDays(startDate, Math.trunc(p.day ?? 0)),
  }));

  const byDate = new Map<string, PlanPassageInput[]>();
  for (const draft of drafts) {
    const date = draft.date as string;
    const list = byDate.get(date);
    if (list) list.push(draft);
    else byDate.set(date, [draft]);
  }

  const items: ReadingPlanItem[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const list = byDate.get(date) || [];
    list.forEach((p, order) => {
      const bookName =
        (p.bookName && p.bookName.trim()) || books.find((b) => b.file === p.bookFile)?.bookName || p.bookFile;
      const startVerse = normalizePositiveInt(p.startVerse);
      const endVerseRaw = normalizePositiveInt(p.endVerse);
      const endVerse = startVerse !== null && endVerseRaw !== null && endVerseRaw < startVerse ? startVerse : endVerseRaw;
      const chapter = Math.trunc(Number(p.chapter));
      items.push({
        id: newPlanItemId(),
        planId,
        date,
        order,
        bookFile: p.bookFile,
        bookName,
        chapter,
        startVerse,
        endVerse,
        label: passageLabel(bookName, chapter, startVerse, endVerse),
        status: "pending",
        completedAt: null,
        completedManually: false,
        updatedAt: iso,
      });
    });
  }
  return { plan, items };
}

/** Crea una lectura suelta (para añadir pasajes a un plan existente). */
export function buildPlanItem(
  planId: string,
  input: PlanPassageInput & { date: string },
  books: BookLike[] = [],
  order = 0,
  now: Date = new Date()
): ReadingPlanItem {
  const errors = validatePassage(input, books, 0, MAX_DURATION_DAYS, false);
  if (errors.length > 0) throw new Error(errors[0]);
  const bookName =
    (input.bookName && input.bookName.trim()) || books.find((b) => b.file === input.bookFile)?.bookName || input.bookFile;
  const chapter = Math.trunc(Number(input.chapter));
  const startVerse = normalizePositiveInt(input.startVerse);
  const endVerseRaw = normalizePositiveInt(input.endVerse);
  const endVerse = startVerse !== null && endVerseRaw !== null && endVerseRaw < startVerse ? startVerse : endVerseRaw;
  return {
    id: newPlanItemId(),
    planId,
    date: input.date,
    order: Math.max(0, Math.trunc(order)),
    bookFile: input.bookFile,
    bookName,
    chapter,
    startVerse,
    endVerse,
    label: passageLabel(bookName, chapter, startVerse, endVerse),
    status: "pending",
    completedAt: null,
    completedManually: false,
    updatedAt: now.toISOString(),
  };
}

/* ---------- Ordenación y consultas ---------- */

export function sortPlanItems(items: ReadingPlanItem[]): ReadingPlanItem[] {
  return [...items].sort(
    (a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id)
  );
}

const STATUS_ORDER: Record<PlanStatus, number> = { active: 0, paused: 1, completed: 2 };

export function sortPlans(plans: ReadingPlan[]): ReadingPlan[] {
  return [...plans].sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      a.startDate.localeCompare(b.startDate) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id)
  );
}

export function planEndDate(plan: ReadingPlan): string {
  return addDays(plan.startDate, Math.max(0, plan.durationDays - 1));
}

/** Lecturas programadas para hoy (cualquier estado del plan). */
export function listTodayItems(items: ReadingPlanItem[], today: string = todayKey()): ReadingPlanItem[] {
  return sortPlanItems(items.filter((i) => i.date === today));
}

/** Lecturas atrasadas puras: pendientes con fecha anterior a hoy. */
export function listOverdueItems(items: ReadingPlanItem[], today: string = todayKey()): ReadingPlanItem[] {
  return sortPlanItems(items.filter((i) => i.status === "pending" && i.date < today));
}

export function getPlanProgress(
  plan: ReadingPlan,
  items: ReadingPlanItem[],
  today: string = todayKey()
): PlanProgress {
  const planItems = sortPlanItems(items.filter((i) => i.planId === plan.id));
  const total = planItems.length;
  const done = planItems.filter((i) => i.status === "done").length;
  const pendingItems = planItems.filter((i) => i.status === "pending");
  const pending = pendingItems.length;
  const overdueItems = plan.status === "active" ? pendingItems.filter((i) => i.date < today) : [];
  const todayItems = planItems.filter((i) => i.date === today);
  const todayDone = todayItems.filter((i) => i.status === "done").length;
  return {
    total,
    done,
    pending,
    overdue: overdueItems.length,
    percent: total > 0 ? Math.round((done / total) * 100) : 0,
    todayTotal: todayItems.length,
    todayDone,
    nextPending: pendingItems[0] ?? null,
    nextOverdue: overdueItems[0] ?? null,
  };
}

/** Próxima lectura a atender: primero hoy, luego atrasada (plan activo), luego la siguiente pendiente. */
export function nextReading(
  plan: ReadingPlan,
  items: ReadingPlanItem[],
  today: string = todayKey()
): ReadingPlanItem | null {
  const pending = sortPlanItems(items.filter((i) => i.planId === plan.id && i.status === "pending"));
  const todayItem = pending.find((i) => i.date === today);
  if (todayItem) return todayItem;
  if (plan.status === "active") {
    const overdue = pending.find((i) => i.date < today);
    if (overdue) return overdue;
  }
  return pending[0] ?? null;
}

/* ---------- Estado del plan ---------- */

export function pausePlan(plan: ReadingPlan, now: Date = new Date()): ReadingPlan {
  if (plan.status !== "active") return plan;
  return { ...plan, status: "paused", updatedAt: now.toISOString() };
}

export function resumePlan(plan: ReadingPlan, now: Date = new Date()): ReadingPlan {
  if (plan.status !== "paused") return plan;
  return { ...plan, status: "active", updatedAt: now.toISOString() };
}

export function planItemsDone(items: ReadingPlanItem[], planId: string): boolean {
  const planItems = items.filter((i) => i.planId === planId);
  return planItems.length > 0 && planItems.every((i) => i.status === "done");
}

/**
 * Estado derivado: un plan activo o en pausa pasa a "completed" cuando todas
 * sus lecturas están hechas; si se desmarca alguna, un plan completado vuelve a "active".
 */
export function completePlanIfDone(plan: ReadingPlan, items: ReadingPlanItem[], now: Date = new Date()): ReadingPlan {
  const allDone = planItemsDone(items, plan.id);
  if (allDone && plan.status !== "completed") {
    return { ...plan, status: "completed", updatedAt: now.toISOString() };
  }
  if (!allDone && plan.status === "completed") {
    return { ...plan, status: "active", updatedAt: now.toISOString() };
  }
  return plan;
}

/* ---------- Vista mensual del calendario ---------- */

/**
 * Matriz mensual con el estado de cumplimiento del plan y la actividad lectora
 * real del detector separados por día. `plans` delimita qué planes cuentan
 * (p. ej. solo el plan abierto); `activityByDate` viene de `reading_daily_stats`.
 */
export function getMonthView(
  plans: ReadingPlan[],
  items: ReadingPlanItem[],
  year: number,
  month: number,
  activityByDate: Record<string, ActivityDay> = {},
  today: string = todayKey(),
  firstDayOfWeek: 0 | 1 = 1
): MonthView {
  const planMap = new Map(plans.map((p) => [p.id, p]));
  const itemsByDate = new Map<string, ReadingPlanItem[]>();
  for (const item of items) {
    if (!planMap.has(item.planId)) continue;
    const list = itemsByDate.get(item.date);
    if (list) list.push(item);
    else itemsByDate.set(item.date, [item]);
  }
  let planDays = 0;
  let activityDays = 0;
  const weeks = monthMatrix(year, month, firstDayOfWeek).map((week) =>
    week.map((key): MonthDay | null => {
      if (!key) return null;
      const dayItems = sortPlanItems(itemsByDate.get(key) || []);
      const total = dayItems.length;
      const done = dayItems.filter((i) => i.status === "done").length;
      const pendingItems = dayItems.filter((i) => i.status === "pending");
      const pending = pendingItems.length;
      const overdue =
        key < today
          ? pendingItems.filter((i) => planMap.get(i.planId)?.status === "active").length
          : 0;
      let status: DayStatus = "none";
      if (total > 0) {
        if (done === total) status = "done";
        else if (overdue > 0) status = "overdue";
        else if (done > 0) status = "partial";
        else status = "pending";
      }
      const raw = activityByDate[key] || {};
      const readingMs = Number.isFinite(Number(raw.readingMs)) ? Math.max(0, Number(raw.readingMs)) : 0;
      const studyMs = Number.isFinite(Number(raw.studyMs)) ? Math.max(0, Number(raw.studyMs)) : 0;
      const sessions = Number.isFinite(Number(raw.sessions)) ? Math.max(0, Number(raw.sessions)) : 0;
      const hasActivity = readingMs > 0 || studyMs > 0 || sessions > 0;
      if (total > 0) planDays += 1;
      if (hasActivity) activityDays += 1;
      const [, , dayStr] = key.split("-");
      return {
        date: key,
        day: Number(dayStr),
        total,
        done,
        pending,
        overdue,
        status,
        isToday: key === today,
        items: dayItems,
        activity: { readingMs, studyMs, sessions, hasActivity },
      };
    })
  );
  return {
    year,
    month,
    label: formatMonthLabel(year, month),
    weeks,
    planDays,
    activityDays,
  };
}

/* ---------- Resumen para Home ---------- */

export function summarizeHomePlans(
  plans: ReadingPlan[],
  items: ReadingPlanItem[],
  today: string = todayKey()
): HomePlanSummary {
  const sorted = sortPlans(plans);
  const activePlans = sorted.filter((p) => p.status === "active");
  const pausedPlans = sorted.filter((p) => p.status === "paused");
  const activePlan = activePlans[0] ?? null;
  const pausedPlan = pausedPlans[0] ?? null;
  const focus = activePlan ?? pausedPlan;
  const progress = focus ? getPlanProgress(focus, items, today) : null;
  const overdueCount = activePlans.reduce((sum, p) => sum + getPlanProgress(p, items, today).overdue, 0);
  return {
    activePlan,
    pausedPlan,
    completedCount: sorted.filter((p) => p.status === "completed").length,
    done: progress?.done ?? 0,
    total: progress?.total ?? 0,
    percent: progress?.percent ?? 0,
    overdueCount,
    todayTotal: progress?.todayTotal ?? 0,
    todayDone: progress?.todayDone ?? 0,
    nextItem: focus ? nextReading(focus, items, today) : null,
  };
}
