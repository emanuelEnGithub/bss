/**
 * Cálculo puro de estadísticas de lectura (sin DOM ni IndexedDB).
 *
 * Integra los agregados del detector (`reading_daily_stats` / `reading_sessions`)
 * con los planes (`reading_plans` / `reading_plan_items`) usando las formas del
 * contrato compartido. Todas las fechas de día son claves locales "YYYY-MM-DD"
 * (nunca UTC). Las cifras son estimaciones basadas en la actividad detectada.
 */

export type StatsPeriod = "today" | "7d" | "30d" | "month" | "all";

export const STATS_PERIODS: { id: StatsPeriod; label: string }[] = [
  { id: "today", label: "Hoy" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
  { id: "month", label: "Mes" },
  { id: "all", label: "Histórico" },
];

export function periodLabel(period: StatsPeriod): string {
  return STATS_PERIODS.find((p) => p.id === period)?.label ?? "Hoy";
}

export type PlanStatus = "active" | "paused" | "completed";

export interface ReadingSession {
  id: string;
  startedAt: number;
  endedAt: number | null;
  updatedAt: number;
  heartbeatAt: number;
  open: boolean;
  interrupted: boolean;
  readingMs: number;
  studyMs: number;
  wordsExposed: number;
  versesExposed: number;
  chapters: string[];
  books: string[];
  wpmAvg: number | null;
  wpmSamples: number;
}

export interface ReadingDailyStat {
  date: string;
  readingMs: number;
  studyMs: number;
  sessions: number;
  wordsExposed: number;
  versesExposed: number;
  chapters: string[];
  books: string[];
  wpmSum: number;
  wpmSamples: number;
  updatedAt: number;
}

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
  status: "pending" | "done";
  completedAt: number | null;
  completedManually: boolean;
  updatedAt: string;
}

export interface PlanProgress {
  planId: string;
  name: string;
  done: number;
  total: number;
  percent: number;
  status: PlanStatus;
}

export interface BookSummary {
  bookFile: string;
  bookName?: string;
  chaptersCount: number;
  chapters?: string[];
  versesExposed?: number;
}

export interface PeriodStats {
  period: StatsPeriod;
  from: string;
  to: string;
  readingMs: number;
  studyMs: number;
  sessions: number;
  activeDays: number;
  streakDays: number;
  wordsExposed: number;
  versesExposed: number;
  chaptersCount: number;
  booksCount: number;
  avgWpm: number | null;
  plansProgress: PlanProgress[];
  books: BookSummary[];
  hasData: boolean;
}

export interface DailyPoint {
  date: string;
  readingMs: number;
  studyMs: number;
  sessions: number;
  wordsExposed: number;
  versesExposed: number;
}

export interface SessionDaySlice {
  sessionId: string;
  date: string;
  readingMs: number;
  studyMs: number;
  wordsExposed: number;
  versesExposed: number;
  startedAt: number;
  endedAt: number;
}

export type CalendarLevel = 0 | 1 | 2 | 3 | 4;

export interface CalendarCell {
  date: string;
  day: number;
  inMonth: boolean;
  level: CalendarLevel;
  readingMs: number;
  studyMs: number;
  sessions: number;
  versesExposed: number;
  wordsExposed: number;
  isToday: boolean;
}

export interface ActivityCalendar {
  year: number;
  month: number;
  label: string;
  weeks: CalendarCell[][];
  activeDays: number;
}

export interface StatsDataInput {
  dailyStats?: unknown;
  sessions?: unknown;
  plans?: unknown;
  planItems?: unknown;
}

export interface PeriodStatsInput extends StatsDataInput {
  period?: StatsPeriod;
  now?: Date | number;
}

export interface DailySeriesInput extends StatsDataInput {
  period?: StatsPeriod;
  now?: Date | number;
}

export interface ActivityCalendarInput extends StatsDataInput {
  year?: number;
  month?: number;
  now?: Date | number;
}

export interface HomeSummary {
  date: string;
  readingMs: number;
  studyMs: number;
  versesExposed: number;
  wordsExposed: number;
  sessions: number;
  hasData: boolean;
  streakDays: number;
  activeDays7: number;
  plansProgress: PlanProgress[];
  activePlansDone: number;
  activePlansTotal: number;
  activePlansPercent: number | null;
  hasPlans: boolean;
}

const BOOK_NAMES: Record<string, string> = {
  "01": "Génesis",
  "02": "Éxodo",
  "03": "Levítico",
  "04": "Números",
  "05": "Deuteronomio",
  "06": "Josué",
  "07": "Jueces",
  "08": "Rut",
  "09": "1 Samuel",
  "10": "2 Samuel",
  "11": "1 Reyes",
  "12": "2 Reyes",
  "13": "1 Crónicas",
  "14": "2 Crónicas",
  "15": "Esdras",
  "16": "Nehemías",
  "17": "Ester",
  "18": "Job",
  "19": "Salmos",
  "20": "Proverbios",
  "21": "Eclesiastés",
  "22": "Cantares",
  "23": "Isaías",
  "24": "Jeremías",
  "25": "Lamentaciones",
  "26": "Ezequiel",
  "27": "Daniel",
  "28": "Oseas",
  "29": "Joel",
  "30": "Amós",
  "31": "Abdías",
  "32": "Jonás",
  "33": "Miqueas",
  "34": "Nahúm",
  "35": "Habacuc",
  "36": "Sofonías",
  "37": "Hageo",
  "38": "Zacarías",
  "39": "Malaquías",
  "40": "Mateo",
  "41": "Marcos",
  "42": "Lucas",
  "43": "Juan",
  "44": "Hechos",
  "45": "Romanos",
  "46": "1 Corintios",
  "47": "2 Corintios",
  "48": "Gálatas",
  "49": "Efesios",
  "50": "Filipenses",
  "51": "Colosenses",
  "52": "1 Tesalonicenses",
  "53": "2 Tesalonicenses",
  "54": "1 Timoteo",
  "55": "2 Timoteo",
  "56": "Tito",
  "57": "Filemón",
  "58": "Hebreos",
  "59": "Santiago",
  "60": "1 Pedro",
  "61": "2 Pedro",
  "62": "1 Juan",
  "63": "2 Juan",
  "64": "3 Juan",
  "65": "Judas",
  "66": "Apocalipsis",
};

export function bookNameForFile(bookFile: string): string | null {
  if (!bookFile) return null;
  const key = /^\d+$/.test(bookFile) ? bookFile.padStart(2, "0") : bookFile;
  return BOOK_NAMES[key] ?? null;
}

/* ---------- Fechas locales ---------- */

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function localDateKey(input: Date | number = new Date()): string {
  const d = typeof input === "number" ? new Date(input) : input;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseLocalDateKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  if (mo < 1 || mo > 12 || day < 1 || day > 31) return null;
  const d = new Date(y, mo - 1, day);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day) return null;
  return d;
}

export function isDateKey(value: unknown): value is string {
  return typeof value === "string" && parseLocalDateKey(value) !== null;
}

export function addDaysKey(key: string, days: number): string {
  const d = parseLocalDateKey(key) ?? new Date();
  d.setDate(d.getDate() + days);
  return localDateKey(d);
}

export function dayBoundsMs(key: string): { start: number; end: number } {
  const d = parseLocalDateKey(key) ?? new Date();
  const y = d.getFullYear();
  const mo = d.getMonth();
  const day = d.getDate();
  return {
    start: new Date(y, mo, day).getTime(),
    end: new Date(y, mo, day + 1).getTime(),
  };
}

function toTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

function toNonNegative(value: unknown, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function roundMs(value: number): number {
  return Math.max(0, Math.round(value));
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const s = item.trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function nowToMs(now?: Date | number): number {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "number" && Number.isFinite(now)) return now;
  return Date.now();
}

/* ---------- Normalización de registros del contrato ---------- */

export function normalizeSession(raw: unknown, index = 0): ReadingSession | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const startedAt = toTimestamp(r.startedAt) ?? toTimestamp(r.start) ?? toTimestamp(r.startTime);
  if (startedAt === null) return null;
  const endedRaw = toTimestamp(r.endedAt) ?? toTimestamp(r.end) ?? toTimestamp(r.endTime);
  const endedAt = endedRaw !== null && endedRaw >= startedAt ? endedRaw : null;
  const open = typeof r.open === "boolean" ? r.open : endedAt === null;
  const readingMs = roundMs(toNonNegative(r.readingMs ?? r.readingTimeMs));
  const studyMs = roundMs(toNonNegative(r.studyMs ?? r.studyTimeMs));
  const wpmSamples = Math.round(toNonNegative(r.wpmSamples));
  const wpmRaw = r.wpmAvg ?? r.wpm;
  const wpmNum = typeof wpmRaw === "number" ? wpmRaw : Number(wpmRaw);
  const wpmAvg = wpmSamples > 0 && Number.isFinite(wpmNum) && wpmNum > 0 ? wpmNum : null;
  return {
    id: typeof r.id === "string" && r.id ? r.id : `session-${startedAt}-${index}`,
    startedAt,
    endedAt,
    updatedAt: toTimestamp(r.updatedAt) ?? endedAt ?? startedAt,
    heartbeatAt: toTimestamp(r.heartbeatAt) ?? toTimestamp(r.updatedAt) ?? endedAt ?? startedAt,
    open,
    interrupted: r.interrupted === true,
    readingMs,
    studyMs,
    wordsExposed: roundMs(toNonNegative(r.wordsExposed ?? r.words)),
    versesExposed: roundMs(toNonNegative(r.versesExposed ?? r.verses)),
    chapters: stringList(r.chapters),
    books: stringList(r.books),
    wpmAvg,
    wpmSamples: wpmAvg === null ? 0 : wpmSamples,
  };
}

export function normalizeDailyStat(raw: unknown): ReadingDailyStat | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const date = typeof r.date === "string" ? r.date : typeof r.day === "string" ? r.day : "";
  if (!isDateKey(date)) return null;
  const chapters = stringList(r.chapters);
  const books = stringList(r.books);
  if (books.length === 0) {
    for (const ch of chapters) {
      const b = ch.split(":")[0];
      if (b && !books.includes(b)) books.push(b);
    }
  }
  return {
    date,
    readingMs: roundMs(toNonNegative(r.readingMs)),
    studyMs: roundMs(toNonNegative(r.studyMs)),
    sessions: Math.round(toNonNegative(r.sessions ?? r.sessionCount)),
    wordsExposed: roundMs(toNonNegative(r.wordsExposed ?? r.words)),
    versesExposed: roundMs(toNonNegative(r.versesExposed ?? r.verses)),
    chapters,
    books,
    wpmSum: toNonNegative(r.wpmSum),
    wpmSamples: Math.round(toNonNegative(r.wpmSamples)),
    updatedAt: toTimestamp(r.updatedAt) ?? 0,
  };
}

export function normalizePlan(raw: unknown): ReadingPlan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id ? r.id : "";
  if (!id) return null;
  const status: PlanStatus = r.status === "paused" || r.status === "completed" ? r.status : "active";
  const startDate = isDateKey(r.startDate) ? r.startDate : isDateKey(r.start) ? (r.start as string) : localDateKey(new Date());
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : typeof r.title === "string" && r.title.trim() ? r.title.trim() : "Plan sin nombre";
  const plan: ReadingPlan = {
    id,
    name,
    description: typeof r.description === "string" ? r.description : "",
    startDate,
    durationDays: Math.max(0, Math.round(toNonNegative(r.durationDays ?? r.duration))),
    status,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
  };
  if (typeof r.templateId === "string") plan.templateId = r.templateId;
  return plan;
}

export function normalizePlanItem(raw: unknown): ReadingPlanItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id ? r.id : "";
  const planId = typeof r.planId === "string" ? r.planId : typeof r.plan === "string" ? r.plan : "";
  const date = isDateKey(r.date) ? r.date : isDateKey(r.day) ? (r.day as string) : "";
  if (!id || !planId || !date) return null;
  const done = r.status === "done" || r.completed === true;
  const bookFile = typeof r.bookFile === "string" ? r.bookFile : typeof r.book === "string" ? r.book : "";
  const chapterNum = Number(r.chapter);
  const chapter = Number.isFinite(chapterNum) ? chapterNum : 0;
  const startVerseRaw = r.startVerse === null || r.startVerse === undefined ? null : Number(r.startVerse);
  const endVerseRaw = r.endVerse === null || r.endVerse === undefined ? null : Number(r.endVerse);
  const bookName = typeof r.bookName === "string" && r.bookName ? r.bookName : bookNameForFile(bookFile) ?? "";
  const label = typeof r.label === "string" && r.label ? r.label : `${bookName || "Pasaje"} ${chapter}`.trim();
  return {
    id,
    planId,
    date,
    order: Math.round(toNonNegative(r.order)),
    bookFile,
    bookName,
    chapter,
    startVerse: startVerseRaw !== null && Number.isFinite(startVerseRaw) ? startVerseRaw : null,
    endVerse: endVerseRaw !== null && Number.isFinite(endVerseRaw) ? endVerseRaw : null,
    label,
    status: done ? "done" : "pending",
    completedAt: toTimestamp(r.completedAt),
    completedManually: r.completedManually === true,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
  };
}

/**
 * Normaliza sesiones, elimina duplicados por id e intervalos idénticos y recorta
 * solapamientos para que un mismo tramo de tiempo no se cuente dos veces.
 */
export function normalizeSessions(rawSessions: unknown): ReadingSession[] {
  const list = Array.isArray(rawSessions) ? rawSessions : [];
  const byId = new Map<string, ReadingSession>();
  for (let i = 0; i < list.length; i += 1) {
    const s = normalizeSession(list[i], i);
    if (!s) continue;
    byId.set(s.id, s);
  }
  const seen = new Set<string>();
  const unique: ReadingSession[] = [];
  for (const s of byId.values()) {
    const key = `${s.startedAt}|${s.endedAt ?? ""}|${s.readingMs}|${s.studyMs}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s);
  }
  unique.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
  const out: ReadingSession[] = [];
  let prevEnd = -Infinity;
  for (const s of unique) {
    const estimatedEnd = s.startedAt + Math.max(0, s.readingMs + s.studyMs);
    const spanEnd = s.endedAt !== null && s.endedAt > s.startedAt ? s.endedAt : Math.max(s.startedAt, estimatedEnd);
    let startedAt = s.startedAt;
    let factor = 1;
    if (startedAt < prevEnd) {
      const span = Math.max(1, spanEnd - s.startedAt);
      const remaining = spanEnd - prevEnd;
      if (remaining <= 0) continue;
      startedAt = prevEnd;
      factor = remaining / span;
    }
    const clamped: ReadingSession =
      factor === 1
        ? s
        : {
            ...s,
            startedAt,
            endedAt: spanEnd > startedAt ? spanEnd : null,
            readingMs: Math.round(s.readingMs * factor),
            studyMs: Math.round(s.studyMs * factor),
            wordsExposed: Math.round(s.wordsExposed * factor),
            versesExposed: Math.round(s.versesExposed * factor),
            wpmSamples: Math.round(s.wpmSamples * factor),
          };
    out.push(clamped);
    if (spanEnd > prevEnd) prevEnd = spanEnd;
  }
  return out;
}

/* ---------- Reparto por día local ---------- */

/**
 * Reparte una sesión entre los días locales que atraviesa. Si cruza la medianoche,
 * los milisegundos de lectura/estudio y las palabras/versículos se distribuyen
 * proporcionalmente al tiempo de solapamiento con cada día (redondeo al final).
 */
export function splitSessionByDay(session: ReadingSession): SessionDaySlice[] {
  const startMs = session.startedAt;
  if (!Number.isFinite(startMs)) return [];
  const explicitEnd = session.endedAt !== null && session.endedAt > startMs ? session.endedAt : null;
  const estimatedEnd = startMs + Math.max(0, session.readingMs + session.studyMs);
  const endMs = explicitEnd ?? (estimatedEnd > startMs ? estimatedEnd : startMs);
  const startDay = localDateKey(startMs);
  if (endMs <= startMs) {
    return [
      {
        sessionId: session.id,
        date: startDay,
        readingMs: session.readingMs,
        studyMs: session.studyMs,
        wordsExposed: session.wordsExposed,
        versesExposed: session.versesExposed,
        startedAt: startMs,
        endedAt: endMs,
      },
    ];
  }
  const span = endMs - startMs;
  const slices: SessionDaySlice[] = [];
  let cursor = startMs;
  let remainingReading = session.readingMs;
  let remainingStudy = session.studyMs;
  let remainingWords = session.wordsExposed;
  let remainingVerses = session.versesExposed;
  let guard = 0;
  while (cursor < endMs && guard < 400) {
    guard += 1;
    const date = localDateKey(cursor);
    const bounds = dayBoundsMs(date);
    const sliceEnd = Math.min(endMs, bounds.end);
    const overlap = Math.max(0, sliceEnd - cursor);
    const fraction = span > 0 ? overlap / span : 1;
    const last = sliceEnd >= endMs;
    const reading = last ? remainingReading : Math.round(session.readingMs * fraction);
    const study = last ? remainingStudy : Math.round(session.studyMs * fraction);
    const words = last ? remainingWords : Math.round(session.wordsExposed * fraction);
    const verses = last ? remainingVerses : Math.round(session.versesExposed * fraction);
    slices.push({
      sessionId: session.id,
      date,
      readingMs: reading,
      studyMs: study,
      wordsExposed: words,
      versesExposed: verses,
      startedAt: cursor,
      endedAt: sliceEnd,
    });
    remainingReading -= reading;
    remainingStudy -= study;
    remainingWords -= words;
    remainingVerses -= verses;
    cursor = sliceEnd;
  }
  return slices;
}

/**
 * Agrega sesiones por día local. Deduplica por id e intervalos solapados, reparte
 * sesiones que cruzan medianoche y cuenta la sesión en el día en que empezó.
 */
export function aggregateDailyFromSessions(sessions: unknown): Record<string, ReadingDailyStat> {
  const normalized = normalizeSessions(sessions);
  const out: Record<string, ReadingDailyStat> = {};
  for (const session of normalized) {
    const slices = splitSessionByDay(session);
    if (slices.length === 0) continue;
    const startDay = localDateKey(session.startedAt);
    let mainIdx = 0;
    for (let i = 1; i < slices.length; i += 1) {
      if (slices[i].readingMs > slices[mainIdx].readingMs) mainIdx = i;
    }
    const wpmSum = session.wpmAvg !== null && session.wpmSamples > 0 ? session.wpmAvg * session.wpmSamples : 0;
    const wpmSamples = session.wpmAvg !== null ? session.wpmSamples : 0;
    const sessionBooks = new Set(session.books);
    for (const ch of session.chapters) {
      const b = ch.split(":")[0];
      if (b) sessionBooks.add(b);
    }
    for (let i = 0; i < slices.length; i += 1) {
      const slice = slices[i];
      const rec: ReadingDailyStat =
        out[slice.date] ??
        {
          date: slice.date,
          readingMs: 0,
          studyMs: 0,
          sessions: 0,
          wordsExposed: 0,
          versesExposed: 0,
          chapters: [],
          books: [],
          wpmSum: 0,
          wpmSamples: 0,
          updatedAt: 0,
        };
      rec.readingMs += slice.readingMs;
      rec.studyMs += slice.studyMs;
      rec.wordsExposed += slice.wordsExposed;
      rec.versesExposed += slice.versesExposed;
      if (slice.date === startDay) rec.sessions += 1;
      if (i === mainIdx) {
        rec.wpmSum += wpmSum;
        rec.wpmSamples += wpmSamples;
      }
      for (const ch of session.chapters) if (!rec.chapters.includes(ch)) rec.chapters.push(ch);
      for (const b of sessionBooks) if (!rec.books.includes(b)) rec.books.push(b);
      rec.updatedAt = Math.max(rec.updatedAt, session.updatedAt || session.endedAt || session.startedAt);
      out[slice.date] = rec;
    }
  }
  return out;
}

function hasActivity(rec: ReadingDailyStat | undefined): boolean {
  if (!rec) return false;
  return (
    rec.readingMs > 0 ||
    rec.studyMs > 0 ||
    rec.sessions > 0 ||
    rec.wordsExposed > 0 ||
    rec.versesExposed > 0 ||
    rec.chapters.length > 0 ||
    rec.books.length > 0
  );
}

/**
 * Mapa diario combinado: los agregados persistidos (`reading_daily_stats`) mandan
 * por fecha; para fechas sin agregado (o con agregado vacío) se derivan de las
 * sesiones con `aggregateDailyFromSessions`.
 */
function buildDailyMap(dailyStats: unknown, sessions: unknown): Map<string, ReadingDailyStat> {
  const map = new Map<string, ReadingDailyStat>();
  const dailyList = Array.isArray(dailyStats) ? dailyStats : [];
  for (const raw of dailyList) {
    const d = normalizeDailyStat(raw);
    if (d) map.set(d.date, d);
  }
  const derived = aggregateDailyFromSessions(Array.isArray(sessions) ? sessions : []);
  for (const [date, rec] of Object.entries(derived)) {
    const existing = map.get(date);
    if (!existing || (!hasActivity(existing) && hasActivity(rec))) map.set(date, rec);
  }
  return map;
}

function computeRange(period: StatsPeriod, nowMs: number, map: Map<string, ReadingDailyStat>): { from: string; to: string } {
  const today = localDateKey(nowMs);
  let from = today;
  if (period === "7d") from = addDaysKey(today, -6);
  else if (period === "30d") from = addDaysKey(today, -29);
  else if (period === "month") from = `${today.slice(0, 7)}-01`;
  else if (period === "all") {
    let earliest = "";
    for (const [date, rec] of map) {
      if (!hasActivity(rec)) continue;
      if (!earliest || date < earliest) earliest = date;
    }
    from = earliest && earliest < today ? earliest : today;
  }
  return { from, to: today };
}

function computeStreak(map: Map<string, ReadingDailyStat>, todayKey: string): number {
  let cursor = todayKey;
  if (!hasActivity(map.get(cursor))) cursor = addDaysKey(todayKey, -1);
  let streak = 0;
  while (hasActivity(map.get(cursor))) {
    streak += 1;
    cursor = addDaysKey(cursor, -1);
  }
  return streak;
}

export function computePlansProgress(plansRaw: unknown, itemsRaw: unknown): PlanProgress[] {
  const plans = (Array.isArray(plansRaw) ? plansRaw : [])
    .map(normalizePlan)
    .filter((p): p is ReadingPlan => p !== null);
  const items = (Array.isArray(itemsRaw) ? itemsRaw : [])
    .map(normalizePlanItem)
    .filter((it): it is ReadingPlanItem => it !== null);
  const counts = new Map<string, { done: number; total: number }>();
  for (const item of items) {
    const c = counts.get(item.planId) ?? { done: 0, total: 0 };
    c.total += 1;
    if (item.status === "done") c.done += 1;
    counts.set(item.planId, c);
  }
  const order: Record<PlanStatus, number> = { active: 0, paused: 1, completed: 2 };
  return plans
    .map((plan) => {
      const c = counts.get(plan.id) ?? { done: 0, total: 0 };
      const percent = c.total > 0 ? Math.round((c.done / c.total) * 100) : 0;
      return { planId: plan.id, name: plan.name, done: c.done, total: c.total, percent, status: plan.status };
    })
    .sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name, "es"));
}

export function computePeriodStats(input: PeriodStatsInput): PeriodStats {
  const period: StatsPeriod = input.period ?? "7d";
  const nowMs = nowToMs(input.now);
  const map = buildDailyMap(input.dailyStats ?? [], input.sessions ?? []);
  const range = computeRange(period, nowMs, map);
  let readingMs = 0;
  let studyMs = 0;
  let sessions = 0;
  let wordsExposed = 0;
  let versesExposed = 0;
  let activeDays = 0;
  let wpmSum = 0;
  let wpmSamples = 0;
  const chapterSet = new Set<string>();
  const bookSet = new Set<string>();
  const chaptersByBook = new Map<string, Set<string>>();
  const addChapter = (ch: string) => {
    if (!ch) return;
    chapterSet.add(ch);
    const bookFile = ch.split(":")[0] || "";
    if (!bookFile) return;
    bookSet.add(bookFile);
    let set = chaptersByBook.get(bookFile);
    if (!set) {
      set = new Set<string>();
      chaptersByBook.set(bookFile, set);
    }
    set.add(ch);
  };
  for (const [date, rec] of map) {
    if (date < range.from || date > range.to) continue;
    readingMs += rec.readingMs;
    studyMs += rec.studyMs;
    sessions += rec.sessions;
    wordsExposed += rec.wordsExposed;
    versesExposed += rec.versesExposed;
    wpmSum += rec.wpmSum;
    wpmSamples += rec.wpmSamples;
    if (hasActivity(rec)) activeDays += 1;
    for (const ch of rec.chapters) addChapter(ch);
    for (const b of rec.books) if (b) bookSet.add(b);
  }
  const books: BookSummary[] = [...bookSet]
    .map((bookFile) => {
      const chs = [...(chaptersByBook.get(bookFile) ?? new Set<string>())].sort((a, b) => {
        const [af, ac] = a.split(":");
        const [bf, bc] = b.split(":");
        return af.localeCompare(bf) || Number(ac) - Number(bc);
      });
      const summary: BookSummary = {
        bookFile,
        chaptersCount: chs.length,
        chapters: chs,
      };
      const name = bookNameForFile(bookFile);
      if (name) summary.bookName = name;
      return summary;
    })
    .sort((a, b) => b.chaptersCount - a.chaptersCount || a.bookFile.localeCompare(b.bookFile));
  const avgWpm = wpmSamples > 0 && wpmSum > 0 ? Math.round((wpmSum / wpmSamples) * 10) / 10 : null;
  const hasData = readingMs > 0 || studyMs > 0 || sessions > 0 || wordsExposed > 0 || versesExposed > 0 || activeDays > 0;
  return {
    period,
    from: range.from,
    to: range.to,
    readingMs,
    studyMs,
    sessions,
    activeDays,
    streakDays: computeStreak(map, localDateKey(nowMs)),
    wordsExposed,
    versesExposed,
    chaptersCount: chapterSet.size,
    booksCount: bookSet.size,
    avgWpm,
    plansProgress: computePlansProgress(input.plans ?? [], input.planItems ?? []),
    books,
    hasData,
  };
}

export function buildDailySeries(input: DailySeriesInput): DailyPoint[] {
  const period: StatsPeriod = input.period ?? "7d";
  const nowMs = nowToMs(input.now);
  const map = buildDailyMap(input.dailyStats ?? [], input.sessions ?? []);
  const range = computeRange(period, nowMs, map);
  const out: DailyPoint[] = [];
  let cursor = range.from;
  let guard = 0;
  while (cursor <= range.to && guard < 3700) {
    guard += 1;
    const rec = map.get(cursor);
    out.push({
      date: cursor,
      readingMs: rec?.readingMs ?? 0,
      studyMs: rec?.studyMs ?? 0,
      sessions: rec?.sessions ?? 0,
      wordsExposed: rec?.wordsExposed ?? 0,
      versesExposed: rec?.versesExposed ?? 0,
    });
    cursor = addDaysKey(cursor, 1);
  }
  return out;
}

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

export function activityLevel(readingMs: number, studyMs: number): CalendarLevel {
  const total = Math.max(0, readingMs) + Math.max(0, studyMs);
  if (total <= 0) return 0;
  if (total < 15 * 60000) return 1;
  if (total < 30 * 60000) return 2;
  if (total < 60 * 60000) return 3;
  return 4;
}

/**
 * Matriz mensual (semanas de lunes a domingo) con nivel de actividad por día.
 * `month` es 1..12.
 */
export function buildActivityCalendar(input: ActivityCalendarInput): ActivityCalendar {
  const nowMs = nowToMs(input.now);
  const nowDate = new Date(nowMs);
  const yearRaw = typeof input.year === "number" && Number.isFinite(input.year) ? input.year : nowDate.getFullYear();
  const monthRaw = typeof input.month === "number" && Number.isFinite(input.month) ? input.month : nowDate.getMonth() + 1;
  const first = new Date(yearRaw, monthRaw - 1, 1);
  const year = first.getFullYear();
  const month = first.getMonth() + 1;
  const map = buildDailyMap(input.dailyStats ?? [], input.sessions ?? []);
  const todayKey = localDateKey(nowMs);
  const firstWeekday = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const weeks: CalendarCell[][] = [];
  let activeDays = 0;
  for (let i = 0; i < totalCells; i += 7) {
    const week: CalendarCell[] = [];
    for (let j = 0; j < 7; j += 1) {
      const index = i + j;
      const cellDate = new Date(year, month - 1, 1 - firstWeekday + index);
      const date = localDateKey(cellDate);
      const inMonth = cellDate.getFullYear() === year && cellDate.getMonth() === month - 1;
      const rec = map.get(date);
      const readingMs = rec?.readingMs ?? 0;
      const studyMs = rec?.studyMs ?? 0;
      if (inMonth && rec && hasActivity(rec)) activeDays += 1;
      week.push({
        date,
        day: cellDate.getDate(),
        inMonth,
        level: activityLevel(readingMs, studyMs),
        readingMs,
        studyMs,
        sessions: rec?.sessions ?? 0,
        versesExposed: rec?.versesExposed ?? 0,
        wordsExposed: rec?.wordsExposed ?? 0,
        isToday: date === todayKey,
      });
    }
    weeks.push(week);
  }
  return {
    year,
    month,
    label: `${MONTH_NAMES[month - 1]} ${year}`,
    weeks,
    activeDays,
  };
}

/**
 * Resumen ligero para Home: solo el agregado de hoy (sin recalcular el histórico),
 * racha/días activos recientes y progreso de planes activos.
 */
export function computeHomeSummary(input: StatsDataInput & { now?: Date | number }): HomeSummary {
  const nowMs = nowToMs(input.now);
  const today = localDateKey(nowMs);
  const dailyList = (Array.isArray(input.dailyStats) ? input.dailyStats : [])
    .map(normalizeDailyStat)
    .filter((d): d is ReadingDailyStat => d !== null);
  const dailyMap = new Map<string, ReadingDailyStat>();
  for (const d of dailyList) dailyMap.set(d.date, d);
  const sessionsRaw = Array.isArray(input.sessions) ? input.sessions : [];

  let todayRec = dailyMap.get(today);
  if (!todayRec || !hasActivity(todayRec)) {
    const bounds = dayBoundsMs(today);
    const todays = normalizeSessions(sessionsRaw).filter((s) => {
      const end = s.endedAt !== null && s.endedAt > s.startedAt ? s.endedAt : s.startedAt + Math.max(0, s.readingMs + s.studyMs);
      return end > bounds.start && s.startedAt < bounds.end;
    });
    if (todays.length > 0) {
      const derived = aggregateDailyFromSessions(todays)[today];
      if (derived && (!todayRec || hasActivity(derived))) todayRec = derived;
    }
  }

  let activityMap: Map<string, ReadingDailyStat>;
  if (dailyMap.size > 0) activityMap = dailyMap;
  else activityMap = new Map(Object.entries(aggregateDailyFromSessions(sessionsRaw)));
  if (todayRec && hasActivity(todayRec)) activityMap.set(today, todayRec);

  let activeDays7 = 0;
  for (let i = 0; i < 7; i += 1) {
    if (hasActivity(activityMap.get(addDaysKey(today, -i)))) activeDays7 += 1;
  }

  const allPlans = computePlansProgress(input.plans ?? [], input.planItems ?? []);
  const activePlans = allPlans.filter((p) => p.status === "active" || p.status === "paused");
  const activePlansDone = activePlans.reduce((sum, p) => sum + p.done, 0);
  const activePlansTotal = activePlans.reduce((sum, p) => sum + p.total, 0);
  return {
    date: today,
    readingMs: todayRec?.readingMs ?? 0,
    studyMs: todayRec?.studyMs ?? 0,
    versesExposed: todayRec?.versesExposed ?? 0,
    wordsExposed: todayRec?.wordsExposed ?? 0,
    sessions: todayRec?.sessions ?? 0,
    hasData: !!todayRec && hasActivity(todayRec),
    streakDays: computeStreak(activityMap, today),
    activeDays7,
    plansProgress: activePlans,
    activePlansDone,
    activePlansTotal,
    activePlansPercent: activePlansTotal > 0 ? Math.round((activePlansDone / activePlansTotal) * 100) : null,
    hasPlans: allPlans.length > 0,
  };
}

/* ---------- Formato legible ---------- */

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 min";
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  const totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

export function formatMinutes(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 min";
  const mins = ms / 60000;
  if (mins < 1) return "<1 min";
  return `${Math.round(mins)} min`;
}

export function formatDayLabel(dateKey: string): string {
  const d = parseLocalDateKey(dateKey);
  if (!d) return dateKey;
  const weekdays = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  return `${weekdays[d.getDay()]} ${d.getDate()} de ${MONTH_NAMES[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}
