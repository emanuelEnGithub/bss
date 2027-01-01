/**
 * Lógica pura del panel de Inicio: saludo según la hora del dispositivo y
 * semana de racha (7 días) derivada de la serie diaria real de estadísticas.
 * Sin DOM ni almacenamiento: se prueba aislada.
 */
import { addDaysKey, parseLocalDateKey, type DailyPoint } from "./readingStats.ts";

export type GreetingPeriod = "morning" | "afternoon" | "evening";

const WEEKDAY_LETTERS = ["D", "L", "M", "X", "J", "V", "S"] as const;

export function greetingPeriod(hour: number): GreetingPeriod {
  const h = ((Math.trunc(Number.isFinite(hour) ? hour : 0) % 24) + 24) % 24;
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 20) return "afternoon";
  return "evening";
}

export function greetingForHour(hour: number): string {
  const period = greetingPeriod(hour);
  if (period === "morning") return "Buenos días";
  if (period === "afternoon") return "Buenas tardes";
  return "Buenas noches";
}

export function greetingForDate(date: Date = new Date()): string {
  return greetingForHour(date.getHours());
}

export interface StreakDay {
  date: string;
  label: string;
  active: boolean;
  isToday: boolean;
}

type ActivityPoint = Pick<DailyPoint, "readingMs" | "studyMs" | "sessions" | "wordsExposed" | "versesExposed">;

export function dayPointHasActivity(point: ActivityPoint | null | undefined): boolean {
  if (!point) return false;
  return (
    point.readingMs > 0 ||
    point.studyMs > 0 ||
    point.sessions > 0 ||
    point.wordsExposed > 0 ||
    point.versesExposed > 0
  );
}

/** Construye siempre 7 días (del más antiguo a hoy) con su estado de actividad. */
export function buildStreakWeek(series: readonly DailyPoint[], todayKey: string): StreakDay[] {
  const byDate = new Map<string, DailyPoint>();
  for (const point of series) byDate.set(point.date, point);
  const days: StreakDay[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const date = addDaysKey(todayKey, -i);
    const parsed = parseLocalDateKey(date);
    days.push({
      date,
      label: parsed ? WEEKDAY_LETTERS[parsed.getDay()] : "",
      active: dayPointHasActivity(byDate.get(date)),
      isToday: i === 0,
    });
  }
  return days;
}
