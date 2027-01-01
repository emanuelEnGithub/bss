/**
 * Persistencia de sesiones de lectura y agregados diarios del detector.
 *
 * Almacenes IndexedDB (base `bbs-cache`):
 *   reading_sessions     keyPath "id", índice "byStart" (startedAt)
 *   reading_daily_stats  keyPath "date" (clave local "YYYY-MM-DD")
 *
 * Patrón de highlightStore/wordNoteStore: caché síncrona en memoria, escritura
 * encadenada y respaldo de `cache/idb.ts` (IndexedDB o localStorage/memoria).
 * Los agregados diarios se reconstruyen desde las sesiones (idempotente): una
 * sesión que cruza la medianoche reparte sus milisegundos por día local.
 */
import {
  STORE_READING_DAILY_STATS,
  STORE_READING_SESSIONS,
  storeDelete,
  storeGetAll,
  storePut,
} from "./cache/idb.ts";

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

export const DEFAULT_RESUME_HEARTBEAT_MS = 10000;

const sessions = new Map<string, ReadingSession>();
const dailyStats = new Map<string, ReadingDailyStat>();
let loaded = false;
let loadPromise: Promise<void> | null = null;
let writeChain: Promise<void> = Promise.resolve();

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Clave local "YYYY-MM-DD" (nunca UTC). */
export function localDateKey(input: Date | number = new Date()): string {
  const d = typeof input === "number" ? new Date(input) : input;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function dayBoundsMs(date: string): { start: number; end: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  return {
    start: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
    end: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(),
  };
}

function nonNegative(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function uniqueStrings(value: unknown): string[] {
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

export function normalizeReadingSession(raw: unknown): ReadingSession | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const startedAt = Number(r.startedAt);
  if (!id || !Number.isFinite(startedAt)) return null;
  const endedRaw = r.endedAt === null || r.endedAt === undefined ? null : Number(r.endedAt);
  const endedAt = endedRaw !== null && Number.isFinite(endedRaw) && endedRaw >= startedAt ? endedRaw : null;
  const heartbeatRaw = Number(r.heartbeatAt);
  const heartbeatAt = Number.isFinite(heartbeatRaw) && heartbeatRaw >= startedAt ? heartbeatRaw : startedAt;
  const updatedRaw = Number(r.updatedAt);
  const updatedAt = Number.isFinite(updatedRaw) && updatedRaw >= startedAt ? updatedRaw : endedAt ?? heartbeatAt;
  const wpmSamples = Math.round(nonNegative(r.wpmSamples));
  const wpmRaw = r.wpmAvg === null || r.wpmAvg === undefined ? NaN : Number(r.wpmAvg);
  const wpmAvg = wpmSamples > 0 && Number.isFinite(wpmRaw) && wpmRaw > 0 ? wpmRaw : null;
  return {
    id,
    startedAt,
    endedAt,
    updatedAt,
    heartbeatAt,
    open: typeof r.open === "boolean" ? r.open : endedAt === null,
    interrupted: r.interrupted === true,
    readingMs: Math.round(nonNegative(r.readingMs)),
    studyMs: Math.round(nonNegative(r.studyMs)),
    wordsExposed: Math.round(nonNegative(r.wordsExposed)),
    versesExposed: Math.round(nonNegative(r.versesExposed)),
    chapters: uniqueStrings(r.chapters),
    books: uniqueStrings(r.books),
    wpmAvg,
    wpmSamples: wpmAvg === null ? 0 : wpmSamples,
  };
}

export function normalizeDailyStat(raw: unknown): ReadingDailyStat | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const date = typeof r.date === "string" ? r.date : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const chapters = uniqueStrings(r.chapters);
  const books = uniqueStrings(r.books);
  for (const ch of chapters) {
    const b = ch.split(":")[0];
    if (b && !books.includes(b)) books.push(b);
  }
  return {
    date,
    readingMs: Math.round(nonNegative(r.readingMs)),
    studyMs: Math.round(nonNegative(r.studyMs)),
    sessions: Math.round(nonNegative(r.sessions)),
    wordsExposed: Math.round(nonNegative(r.wordsExposed)),
    versesExposed: Math.round(nonNegative(r.versesExposed)),
    chapters,
    books,
    wpmSum: nonNegative(r.wpmSum),
    wpmSamples: Math.round(nonNegative(r.wpmSamples)),
    updatedAt: nonNegative(r.updatedAt),
  };
}

function copySession(s: ReadingSession): ReadingSession {
  return { ...s, chapters: s.chapters.slice(), books: s.books.slice() };
}

function copyDailyStat(s: ReadingDailyStat): ReadingDailyStat {
  return { ...s, chapters: s.chapters.slice(), books: s.books.slice() };
}

export function newReadingSessionId(now: number = Date.now()): string {
  let rand: string;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    rand = crypto.randomUUID().slice(0, 8);
  } else if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    rand = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } else {
    rand = now.toString(36).slice(-8);
  }
  return `rs_${now.toString(36)}_${rand}`;
}

/* ---------- Carga ---------- */

export function ensureReadingSessionsLoaded(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const [storedSessions, storedStats] = await Promise.all([
        storeGetAll<unknown>(STORE_READING_SESSIONS),
        storeGetAll<unknown>(STORE_READING_DAILY_STATS),
      ]);
      for (const raw of storedSessions) {
        const session = normalizeReadingSession(raw);
        if (session) sessions.set(session.id, session);
      }
      for (const raw of storedStats) {
        const stat = normalizeDailyStat(raw);
        if (stat) dailyStats.set(stat.date, stat);
      }
    } catch {
      /* Sin IndexedDB ni localStorage: la caché en memoria sigue disponible. */
    } finally {
      loaded = true;
      loadPromise = null;
    }
  })();
  return loadPromise;
}

export function isReadingSessionsLoaded(): boolean {
  return loaded;
}

/** Recarga desde el almacén (pruebas / recarga). */
export async function reloadReadingSessions(): Promise<void> {
  if (loadPromise) {
    try {
      await loadPromise;
    } catch {
      /* ignora */
    }
  }
  try {
    await writeChain;
  } catch {
    /* ignora */
  }
  loaded = false;
  loadPromise = null;
  sessions.clear();
  dailyStats.clear();
  await ensureReadingSessionsLoaded();
}

/* ---------- Lecturas síncronas ---------- */

export function listSessions(): ReadingSession[] {
  return [...sessions.values()]
    .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
    .map(copySession);
}

export function getSession(id: string): ReadingSession | undefined {
  const s = sessions.get(id);
  return s ? copySession(s) : undefined;
}

export function getOpenSession(): ReadingSession | undefined {
  const open = [...sessions.values()].filter((s) => s.open).sort((a, b) => b.heartbeatAt - a.heartbeatAt);
  return open[0] ? copySession(open[0]) : undefined;
}

export function getDailyStats(date: string): ReadingDailyStat | undefined {
  const s = dailyStats.get(date);
  return s ? copyDailyStat(s) : undefined;
}

export function listDailyStats(): ReadingDailyStat[] {
  return [...dailyStats.values()].sort((a, b) => a.date.localeCompare(b.date)).map(copyDailyStat);
}

/* ---------- Agregación diaria pura ---------- */

interface SessionSlice {
  date: string;
  readingMs: number;
  studyMs: number;
  wordsExposed: number;
  versesExposed: number;
}

/** Reparte una sesión entre los días locales que atraviesa (ms y conteos proporcionales). */
export function splitSessionByLocalDay(session: ReadingSession): SessionSlice[] {
  const startMs = session.startedAt;
  if (!Number.isFinite(startMs)) return [];
  const explicitEnd = session.endedAt !== null && session.endedAt > startMs ? session.endedAt : null;
  const estimatedEnd = startMs + Math.max(0, session.readingMs + session.studyMs);
  const endMs = explicitEnd ?? (estimatedEnd > startMs ? estimatedEnd : startMs);
  const startDay = localDateKey(startMs);
  if (endMs <= startMs) {
    return [
      {
        date: startDay,
        readingMs: session.readingMs,
        studyMs: session.studyMs,
        wordsExposed: session.wordsExposed,
        versesExposed: session.versesExposed,
      },
    ];
  }
  const span = endMs - startMs;
  const slices: SessionSlice[] = [];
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
    const readingMs = last ? remainingReading : Math.round(session.readingMs * fraction);
    const studyMs = last ? remainingStudy : Math.round(session.studyMs * fraction);
    const wordsExposed = last ? remainingWords : Math.round(session.wordsExposed * fraction);
    const versesExposed = last ? remainingVerses : Math.round(session.versesExposed * fraction);
    slices.push({ date, readingMs, studyMs, wordsExposed, versesExposed });
    remainingReading -= readingMs;
    remainingStudy -= studyMs;
    remainingWords -= wordsExposed;
    remainingVerses -= versesExposed;
    cursor = sliceEnd;
  }
  return slices;
}

/** Agrega sesiones en registros diarios locales (idempotente, sin duplicar por id). */
export function aggregateDailyStats(sessionsInput: readonly ReadingSession[]): ReadingDailyStat[] {
  const byId = new Map<string, ReadingSession>();
  for (const raw of sessionsInput) {
    const s = normalizeReadingSession(raw);
    if (s) byId.set(s.id, s);
  }
  const out = new Map<string, ReadingDailyStat>();
  for (const session of byId.values()) {
    const slices = splitSessionByLocalDay(session);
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
      let rec = out.get(slice.date);
      if (!rec) {
        rec = {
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
        out.set(slice.date, rec);
      }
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
    }
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function sameStat(a: ReadingDailyStat, b: ReadingDailyStat): boolean {
  return (
    a.date === b.date &&
    a.readingMs === b.readingMs &&
    a.studyMs === b.studyMs &&
    a.sessions === b.sessions &&
    a.wordsExposed === b.wordsExposed &&
    a.versesExposed === b.versesExposed &&
    a.wpmSum === b.wpmSum &&
    a.wpmSamples === b.wpmSamples &&
    a.updatedAt === b.updatedAt &&
    a.chapters.join("|") === b.chapters.join("|") &&
    a.books.join("|") === b.books.join("|")
  );
}

function enqueue(job: () => Promise<void>): Promise<void> {
  writeChain = writeChain.then(job).catch(() => {
    /* el respaldo en memoria sigue disponible */
  });
  return writeChain;
}

async function persistDailyStatsFor(sessionsList: readonly ReadingSession[]): Promise<ReadingDailyStat[]> {
  const computed = aggregateDailyStats(sessionsList);
  const wanted = new Set(computed.map((s) => s.date));
  const stale = [...dailyStats.keys()].filter((d) => !wanted.has(d));
  for (const date of stale) {
    dailyStats.delete(date);
    await storeDelete(STORE_READING_DAILY_STATS, date);
  }
  for (const stat of computed) {
    const prev = dailyStats.get(stat.date);
    dailyStats.set(stat.date, copyDailyStat(stat));
    if (!prev || !sameStat(prev, stat)) {
      await storePut(STORE_READING_DAILY_STATS, stat);
    }
  }
  return computed.map(copyDailyStat);
}

/* ---------- Escrituras ---------- */

export function saveSession(session: ReadingSession): Promise<void> {
  const record = normalizeReadingSession(session);
  if (!record) return Promise.resolve();
  sessions.set(record.id, copySession(record));
  return enqueue(async () => {
    await storePut(STORE_READING_SESSIONS, record);
    await persistDailyStatsFor([...sessions.values()]);
  });
}

export function closeSession(
  id: string,
  endedAt: number,
  options: { interrupted?: boolean; updatedAt?: number } = {}
): Promise<ReadingSession | null> {
  return ensureReadingSessionsLoaded().then(() => {
    const prev = sessions.get(id);
    if (!prev) return null;
    const t = Number.isFinite(endedAt) ? endedAt : Date.now();
    const interrupted = options.interrupted === true;
    const closed: ReadingSession = {
      ...copySession(prev),
      open: false,
      endedAt: interrupted ? Math.min(prev.heartbeatAt, t) : Math.max(prev.startedAt, t),
      heartbeatAt: interrupted ? prev.heartbeatAt : Math.max(prev.heartbeatAt, t),
      interrupted,
      updatedAt: options.updatedAt ?? t,
    };
    const record = normalizeReadingSession(closed);
    if (!record) return null;
    sessions.set(record.id, copySession(record));
    return enqueue(async () => {
      await storePut(STORE_READING_SESSIONS, record);
      await persistDailyStatsFor([...sessions.values()]);
    }).then(() => copySession(record));
  });
}

export function upsertDailyStat(stat: ReadingDailyStat): Promise<void> {
  const record = normalizeDailyStat(stat);
  if (!record) return Promise.resolve();
  dailyStats.set(record.date, copyDailyStat(record));
  return enqueue(async () => {
    await storePut(STORE_READING_DAILY_STATS, record);
  });
}

export function rebuildDailyStats(sessionsInput?: readonly ReadingSession[]): Promise<ReadingDailyStat[]> {
  return ensureReadingSessionsLoaded().then(() => {
    const list = sessionsInput ? sessionsInput.map(normalizeReadingSession).filter((s): s is ReadingSession => s !== null) : [...sessions.values()];
    return enqueue(async () => {
      await persistDailyStatsFor(list);
    }).then(() => aggregateDailyStats(list));
  });
}

/**
 * Recupera sesiones abiertas tras un cierre inesperado.
 * - Nunca deja más de una sesión abierta.
 * - Si el latido es reciente (<= freshMs) la sesión más nueva se conserva abierta para reanudarla.
 * - Las demás se cierran en su `heartbeatAt` con `interrupted: true` (sin prolongar la sesión).
 * Devuelve las sesiones cerradas como interrumpidas.
 */
export function recoverInterruptedSessions(
  now: number = Date.now(),
  options: { freshMs?: number } = {}
): Promise<ReadingSession[]> {
  return ensureReadingSessionsLoaded().then(() => {
    const freshMs = Number.isFinite(options.freshMs) ? Number(options.freshMs) : DEFAULT_RESUME_HEARTBEAT_MS;
    const openList = [...sessions.values()]
      .filter((s) => s.open)
      .sort((a, b) => b.heartbeatAt - a.heartbeatAt || b.startedAt - a.startedAt || b.id.localeCompare(a.id));
    if (openList.length === 0) return [];
    const closed: ReadingSession[] = [];
    const newest = openList[0];
    const resumable = now - newest.heartbeatAt <= freshMs;
    for (const s of openList) {
      if (s.id === newest.id && resumable) continue;
      const end = Math.min(s.heartbeatAt, now);
      const record: ReadingSession = {
        ...copySession(s),
        open: false,
        endedAt: Math.max(s.startedAt, end),
        interrupted: true,
        updatedAt: now,
      };
      const normalized = normalizeReadingSession(record);
      if (!normalized) continue;
      sessions.set(normalized.id, normalized);
      closed.push(copySession(normalized));
    }
    if (closed.length === 0) return [];
    return enqueue(async () => {
      for (const s of closed) await storePut(STORE_READING_SESSIONS, s);
      await persistDailyStatsFor([...sessions.values()]);
    }).then(() => closed);
  });
}
