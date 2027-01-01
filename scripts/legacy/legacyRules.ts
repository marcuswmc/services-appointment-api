/**
 * Comportamento ANTERIOR à agenda no backend, copiado tal como estava, para a migração
 * (migrate-schedule.ts) e a comparação (compare-slots.ts). Não usar no código da API.
 *
 * - Regras do site: sattis-nextjs-website/src/components/appointmentForm/utils/dateUtils.ts
 *   e availableTimeUtils.ts (main de 13-12-2026)
 * - Algoritmo de slots da API: src/services/appointmentService.ts (main e4fb04e)
 */
import { toMinutes, toTimeString, weekdayOf } from "../../src/utils/time";

// ---------------------------------------------------------------------------
// dateUtils.ts (site)
// ---------------------------------------------------------------------------
export const ALLOWED_MONDAY = ["2026-12-21", "2026-12-28"];
export const BLOCKED_DAYS = ["2026-12-01", "2026-12-08", "2026-12-25", "2026-12-26", "2027-01-01", "2027-01-02"];
export const PROFESSIONAL_BLOCKED_DAYS: Record<string, string[]> = {
  "André": ["2026-10-03"],
  Ji: ["2026-11-17", "2026-11-18", "2026-12-08"],
  Paulinha: ["2026-11-21"],
};

export interface LegacyTimeRule {
  professional?: string;
  days?: string[];
  blockRanges?: { from: string; to: string }[]; // horas de INÍCIO bloqueadas, ambos inclusivos
}
export const GLOBAL_TIME_RULES: LegacyTimeRule[] = [
  { blockRanges: [{ from: "14:30", to: "19:45" }], days: ["2026-12-24", "2026-12-31"] },
];
export const PROFESSIONAL_TIME_RULES: Record<string, LegacyTimeRule[]> = {
  Paulinha: [{ professional: "Paulinha", blockRanges: [{ from: "09:30", to: "12:30" }], days: ["2026-11-24"] }],
};

/** isDateDisabled() do site, sem a parte "datas passadas". */
export function legacyIsDateDisabled(date: string, professionalName?: string): boolean {
  const weekday = weekdayOf(date);
  const isAllowedMonday = ALLOWED_MONDAY.includes(date) && weekday === 1;
  if (!isAllowedMonday && (weekday === 0 || weekday === 1)) return true;
  if (BLOCKED_DAYS.includes(date)) return true; // no site, o global aplica-se a todos os nomes
  if (professionalName && PROFESSIONAL_BLOCKED_DAYS[professionalName]?.includes(date)) return true;
  return false;
}

/** getFilteredTimes() + filterAvailableTimes() do site. */
export function legacyFilterTimes(times: string[], professionalName: string | undefined, date: string): string[] {
  const rules = [...GLOBAL_TIME_RULES, ...(professionalName ? PROFESSIONAL_TIME_RULES[professionalName] ?? [] : [])];
  const applicable = rules.filter((r) => {
    if (r.professional && r.professional !== professionalName) return false;
    if (r.days?.length) return r.days.includes(date);
    return true;
  });
  const ranges = applicable.flatMap((r) => r.blockRanges ?? []);
  return times.filter((t) => !ranges.some((r) => toMinutes(t) >= toMinutes(r.from) && toMinutes(t) <= toMinutes(r.to)));
}

// ---------------------------------------------------------------------------
// appointmentService.ts (API, antes da agenda)
// ---------------------------------------------------------------------------
const AVAILABLE_APPOINTMENT_SLOTS = [
  { start: "09:30", end: "12:30" },
  { start: "14:30", end: "19:45" },
];

function getLastPossibleStartTime(duration: number): number {
  if (duration === 45) return toMinutes("19:45");
  return toMinutes("19:30");
}

type Busy = { start: number; end: number };

/** computeAvailableSlots() antigo, com as marcações já carregadas ({ time, duration }). */
export function legacyComputeSlots(duration: number, appointments: { time: string; duration: number }[]): string[] {
  const busy: Busy[] = appointments
    .map((a) => ({ start: toMinutes(a.time), end: toMinutes(a.time) + a.duration }))
    .sort((a, b) => a.start - b.start);
  const conflicts = (start: number) =>
    busy.some((b) => !(start + duration <= b.start || start >= b.end));
  const slots: string[] = [];

  const push = (from: number, to: number, list: Busy[]) => {
    for (let cursor = from; cursor <= to; cursor += duration) {
      const free = !list.some((b) => !(cursor + duration <= b.start || cursor >= b.end));
      if (free && !conflicts(cursor)) slots.push(toTimeString(cursor));
    }
  };

  for (const period of AVAILABLE_APPOINTMENT_SLOTS) {
    const blockStart = toMinutes(period.start);
    const blockEnd = toMinutes(period.end);
    const effectiveBlockEnd = Math.min(blockEnd, getLastPossibleStartTime(duration));
    let cursor = blockStart;
    const blockBusy = busy.filter((i) => i.start < blockEnd && i.end > blockStart);
    for (const iv of blockBusy) {
      push(cursor, Math.min(iv.start, effectiveBlockEnd), blockBusy);
      cursor = iv.end;
    }
    push(cursor, effectiveBlockEnd, blockBusy);
  }
  return Array.from(new Set(slots)).sort((a, b) => toMinutes(a) - toMinutes(b));
}

/** Resultado final que o cliente via: API antiga + filtros do site. */
export function legacyVisibleSlots(
  date: string,
  professionalName: string,
  duration: number,
  appointments: { time: string; duration: number }[],
): string[] {
  if (legacyIsDateDisabled(date, professionalName)) return [];
  return legacyFilterTimes(legacyComputeSlots(duration, appointments), professionalName, date);
}
