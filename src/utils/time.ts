/**
 * Utilitários de datas e horas da agenda.
 * Datas são strings "yyyy-MM-dd" e horas "HH:mm", sempre no fuso do estúdio (Europe/Lisbon).
 * O Render corre em UTC: nunca usar `new Date("yyyy-MM-dd")` para saber o dia de hoje.
 */
export const STUDIO_TIMEZONE = "Europe/Lisbon";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isValidTime = (value: unknown): value is string =>
  typeof value === "string" && TIME_RE.test(value);

export const isValidDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return d.toISOString().slice(0, 10) === value; // rejeita 2026-02-30
};

export const isValidMonth = (value: unknown): value is string =>
  typeof value === "string" && MONTH_RE.test(value);

export const toMinutes = (time: string): number => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export const toTimeString = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
};

/** Dia da semana (0 = domingo … 6 = sábado) de uma data "yyyy-MM-dd". */
export const weekdayOf = (date: string): number => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Soma `days` dias a uma data "yyyy-MM-dd". */
export const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Todas as datas de um mês "yyyy-MM". */
export const datesOfMonth = (month: string): string[] => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
};

/** Data e hora atuais no fuso do estúdio. */
export const nowInStudio = (now: Date = new Date()): { date: string; minutes: number } => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: STUDIO_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
};
