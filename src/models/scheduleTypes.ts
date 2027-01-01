import { Schema } from "mongoose";

/** Período de atendimento: `lastStart` é a última hora a que se pode começar uma marcação. */
export interface Period {
  start: string; // "HH:mm"
  lastStart: string; // "HH:mm"
  /** Última hora de início dos serviços com mais de LONG_SERVICE_MINUTES (omisso = lastStart). */
  lastStartLong?: string; // "HH:mm"
}

/** Serviços mais longos do que isto seguem `lastStartLong`, para não acabarem demasiado tarde. */
export const LONG_SERVICE_MINUTES = 45;

/** Última hora de início de um período para um serviço com esta duração. */
export const lastStartFor = (period: Period, duration: number): string =>
  duration > LONG_SERVICE_MINUTES && period.lastStartLong ? period.lastStartLong : period.lastStart;

/** Intervalo indisponível [from, to): nenhuma marcação pode sobrepor-se. */
export interface TimeRange {
  from: string; // "HH:mm"
  to: string; // "HH:mm"
}

export const WEEKDAYS = ["0", "1", "2", "3", "4", "5", "6"] as const; // 0 = domingo
export type Weekday = (typeof WEEKDAYS)[number];
export type WeeklySchedule = Record<Weekday, Period[]>;

export const PeriodSchema = new Schema<Period>(
  {
    start: { type: String, required: true },
    lastStart: { type: String, required: true },
    lastStartLong: { type: String },
  },
  { _id: false },
);

export const TimeRangeSchema = new Schema<TimeRange>(
  {
    from: { type: String, required: true },
    to: { type: String, required: true },
  },
  { _id: false },
);

export const WeeklyScheduleSchema = new Schema<WeeklySchedule>(
  Object.fromEntries(WEEKDAYS.map((d) => [d, { type: [PeriodSchema], default: [] }])),
  { _id: false },
);
