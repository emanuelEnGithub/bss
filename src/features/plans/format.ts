/** Textos y formatos en español para la feature de planes de lectura. */
import {
  formatDayShort,
  parseDayKey,
  planEndDate,
  type DayStatus,
  type PlanStatus,
  type ReadingPlan,
} from "../../core/readingPlans.ts";
import { preferences } from "../../core/preferences.ts";

export function planStatusLabel(status: PlanStatus): string {
  if (status === "paused") return "En pausa";
  if (status === "completed") return "Completado";
  return "Activo";
}

export function dayStatusLabel(status: DayStatus): string {
  if (status === "done") return "Completado";
  if (status === "partial") return "Parcial";
  if (status === "pending") return "Pendiente";
  if (status === "overdue") return "Atrasado";
  return "Sin lecturas";
}

export function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatDateRange(plan: ReadingPlan): string {
  const end = planEndDate(plan);
  const a = parseDayKey(plan.startDate);
  const b = parseDayKey(end);
  if (preferences.get("app.dateFormat") === "iso") {
    return `${plan.startDate} – ${end} · ${plural(plan.durationDays, "día", "días")}`;
  }
  const from = a ? `${formatDayShort(plan.startDate)} ${a.getFullYear()}` : plan.startDate;
  const to = b ? `${formatDayShort(end)} ${b.getFullYear()}` : end;
  return `${from} – ${to} · ${plural(plan.durationDays, "día", "días")}`;
}

/** Duración estimada legible: "0 min", "<1 min", "45 min", "1 h 5 min". */
export function formatDurationMs(ms: number): string {
  const value = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (value === 0) return "0 min";
  const totalMinutes = Math.round(value / 60000);
  if (totalMinutes < 1) return "<1 min";
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
}
