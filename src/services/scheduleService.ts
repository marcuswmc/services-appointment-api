import mongoose, { Types } from "mongoose";
import StudioScheduleModel from "../models/studioScheduleModel";
import ScheduleExceptionModel, {
  EXCEPTION_TYPES,
  ExceptionType,
  IScheduleException,
} from "../models/scheduleExceptionModel";
import ProfessionalModel from "../models/professionalModel";
import AppointmentModel, { IAppointment } from "../models/appointmentModel";
import { lastStartFor, Period, TimeRange, WEEKDAYS, WeeklySchedule } from "../models/scheduleTypes";
import {
  addDays,
  datesOfMonth,
  isValidDate,
  isValidMonth,
  isValidTime,
  nowInStudio,
  toMinutes,
  weekdayOf,
} from "../utils/time";

/** Erro de validação/negócio com o status HTTP a devolver. */
export class ScheduleError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/**
 * Horário usado enquanto não existir um StudioSchedule na BD (igual ao que estava no código):
 * terça a sábado, manhã 09:30–12:30 e tarde 14:30–19:45 (última hora de início),
 * com os serviços de mais de 45 min a começar no máximo às 19:30.
 */
const WORKDAY: Period[] = [
  { start: "09:30", lastStart: "12:30" },
  { start: "14:30", lastStart: "19:45", lastStartLong: "19:30" },
];
export const DEFAULT_WEEKLY: WeeklySchedule = {
  "0": [],
  "1": [],
  "2": WORKDAY,
  "3": WORKDAY,
  "4": WORKDAY,
  "5": WORKDAY,
  "6": WORKDAY,
};

export interface ResolvedDay {
  /** Períodos em que se pode começar uma marcação (vazio = fechado). */
  periods: Period[];
  /** Faixas indisponíveis [from, to) a tratar como ocupadas. */
  blocks: TimeRange[];
}

type LeanException = Pick<
  IScheduleException,
  "professionalId" | "startDate" | "endDate" | "type" | "ranges" | "periods"
>;

interface ScheduleContext {
  professionalId: string | null;
  base: WeeklySchedule; // horário do profissional, ou do estúdio
  exceptions: LeanException[];
}

const MAX_RANGE_DAYS = 366;

class ScheduleService {
  // ---------------------------------------------------------------------------
  // Resolução de dias
  // ---------------------------------------------------------------------------

  /** Horário semanal do estúdio (ou o default, se ainda não houver na BD). */
  getStudioWeekly = async (): Promise<{ weekly: WeeklySchedule; isDefault: boolean }> => {
    const doc = await StudioScheduleModel.findOne().lean();
    if (!doc) return { weekly: DEFAULT_WEEKLY, isDefault: true };
    return { weekly: normalizeWeekly(doc.weekly), isDefault: false };
  };

  /** Carrega de uma vez tudo o que é preciso para resolver os dias entre `from` e `to`. */
  loadContext = async (
    professionalId: string | null,
    from: string,
    to: string,
  ): Promise<ScheduleContext> => {
    const { weekly: studioWeekly } = await this.getStudioWeekly();
    let base = studioWeekly;

    if (professionalId) {
      if (!mongoose.isValidObjectId(professionalId)) {
        throw new ScheduleError("Invalid professionalId.");
      }
      const pro = await ProfessionalModel.findById(professionalId).select("weeklySchedule").lean();
      if (!pro) throw new ScheduleError("Professional not found.", 404);
      if (pro.weeklySchedule) base = normalizeWeekly(pro.weeklySchedule);
    }

    const exceptions = await ScheduleExceptionModel.find({
      startDate: { $lte: to },
      endDate: { $gte: from },
      professionalId: professionalId
        ? { $in: [null, new Types.ObjectId(professionalId)] }
        : null,
    })
      .select("professionalId startDate endDate type ranges periods")
      .lean<LeanException[]>();

    return { professionalId, base, exceptions };
  };

  /**
   * Regras (ver decisions/0001–0003 no vault):
   * 1. base = horário semanal do profissional ?? do estúdio
   * 2. CLOSED (estúdio ou profissional) → fechado; o fecho ganha sempre
   * 3. OPEN (profissional, senão estúdio) → abre com `periods`, ou com o horário de um dia útil normal
   * 4. BLOCK (estúdio e profissional) → faixas indisponíveis
   */
  resolveFromContext = (ctx: ScheduleContext, date: string): ResolvedDay => {
    const today = ctx.exceptions.filter((e) => e.startDate <= date && e.endDate >= date);
    const isPro = (e: LeanException) => e.professionalId != null;

    if (today.some((e) => e.type === "CLOSED")) return { periods: [], blocks: [] };

    let periods = ctx.base[String(weekdayOf(date)) as keyof WeeklySchedule] ?? [];

    const opens = today.filter((e) => e.type === "OPEN");
    const open = opens.find(isPro) ?? opens.find((e) => !isPro(e));
    if (open) {
      if (open.periods?.length) periods = open.periods;
      else if (periods.length === 0) periods = defaultWorkday(ctx.base);
    }

    const blocks = today.filter((e) => e.type === "BLOCK").flatMap((e) => e.ranges ?? []);
    return { periods: sortPeriods(periods), blocks };
  };

  resolveDay = async (professionalId: string | null, date: string): Promise<ResolvedDay> => {
    const ctx = await this.loadContext(professionalId, date, date);
    return this.resolveFromContext(ctx, date);
  };

  /** Dias do mês sem nenhum horário possível (fechados, ou com todos os períodos bloqueados). */
  getClosedDates = async (professionalId: string, month: string): Promise<string[]> => {
    if (!isValidMonth(month)) throw new ScheduleError("Invalid month (expected yyyy-MM).");
    const dates = datesOfMonth(month);
    const ctx = await this.loadContext(professionalId, dates[0], dates[dates.length - 1]);
    return dates.filter((date) => isFullyClosed(this.resolveFromContext(ctx, date)));
  };

  // ---------------------------------------------------------------------------
  // Horário semanal
  // ---------------------------------------------------------------------------

  /** Devolve também as marcações futuras que ficam fora do novo horário (aviso; nada é cancelado). */
  updateStudioWeekly = async (weekly: unknown, userId?: string) => {
    const valid = validateWeekly(weekly);
    const doc = await StudioScheduleModel.findOneAndUpdate(
      {},
      { weekly: valid, updatedBy: toObjectIdOrUndefined(userId) },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    ).lean();
    // Só os profissionais que seguem o horário do estúdio são afetados
    const pros = await ProfessionalModel.find({ weeklySchedule: null }).select("_id").lean();
    return {
      weekly: normalizeWeekly(doc!.weekly),
      isDefault: false,
      conflicts: await this.findOutsideSchedule(pros.map((p) => String(p._id))),
    };
  };

  setProfessionalWeekly = async (professionalId: string, weekly: unknown) => {
    if (!mongoose.isValidObjectId(professionalId)) throw new ScheduleError("Invalid professionalId.");
    const value = weekly === null ? null : validateWeekly(weekly);
    const pro = await ProfessionalModel.findByIdAndUpdate(
      professionalId,
      { weeklySchedule: value },
      { new: true },
    ).populate("services");
    if (!pro) throw new ScheduleError("Professional not found.", 404);
    return { professional: pro, conflicts: await this.findOutsideSchedule([professionalId]) };
  };

  /** Marcações CONFIRMED de hoje em diante cuja hora já não cabe no horário do profissional. */
  private findOutsideSchedule = async (professionalIds: string[]) => {
    const today = nowInStudio().date;
    const conflicts: ReturnType<typeof toConflict>[] = [];
    for (const professionalId of professionalIds) {
      const appointments = await AppointmentModel.find({
        professionalId,
        status: "CONFIRMED",
        date: { $gte: today },
      })
        .sort({ date: 1, time: 1 })
        .populate("serviceId professionalId");
      if (appointments.length === 0) continue;

      const ctx = await this.loadContext(professionalId, today, appointments[appointments.length - 1].date);
      for (const appt of appointments) {
        const start = toMinutes(appt.time);
        const duration = (appt.serviceId as any)?.duration ?? 0;
        const fits = this.resolveFromContext(ctx, appt.date).periods.some(
          (p) => start >= toMinutes(p.start) && start <= toMinutes(lastStartFor(p, duration)),
        );
        if (!fits) conflicts.push(toConflict(appt));
      }
    }
    return conflicts.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  };

  // ---------------------------------------------------------------------------
  // Exceções
  // ---------------------------------------------------------------------------

  listExceptions = async (query: { from?: unknown; to?: unknown; professionalId?: unknown }) => {
    const filter: Record<string, unknown> = {};
    if (query.from !== undefined) {
      if (!isValidDate(query.from)) throw new ScheduleError("Invalid from (expected yyyy-MM-dd).");
      filter.endDate = { $gte: query.from };
    }
    if (query.to !== undefined) {
      if (!isValidDate(query.to)) throw new ScheduleError("Invalid to (expected yyyy-MM-dd).");
      filter.startDate = { $lte: query.to };
    }
    if (query.professionalId === "studio") {
      filter.professionalId = null;
    } else if (query.professionalId !== undefined) {
      if (!mongoose.isValidObjectId(query.professionalId)) {
        throw new ScheduleError("Invalid professionalId.");
      }
      filter.professionalId = new Types.ObjectId(String(query.professionalId));
    }
    return ScheduleExceptionModel.find(filter)
      .sort({ startDate: 1, createdAt: 1 })
      .populate("professionalId", "name")
      .populate("createdBy updatedBy", "name email");
  };

  /** Marcações que uma exceção afetaria, sem gravar nada (para avisar antes de guardar). */
  previewException = async (input: unknown) => ({
    conflicts: await this.findConflicts(await validateExceptionInput(input)),
  });

  createException = async (input: unknown, userId?: string) => {
    const data = await validateExceptionInput(input);
    const exception = await ScheduleExceptionModel.create({
      ...data,
      createdBy: toObjectIdOrUndefined(userId),
      updatedBy: toObjectIdOrUndefined(userId),
    });
    return { exception, conflicts: await this.findConflicts(data) };
  };

  updateException = async (id: string, input: unknown, userId?: string) => {
    if (!mongoose.isValidObjectId(id)) throw new ScheduleError("Invalid exception id.");
    const data = await validateExceptionInput(input);
    const exception = await ScheduleExceptionModel.findByIdAndUpdate(
      id,
      { ...data, updatedBy: toObjectIdOrUndefined(userId) },
      { new: true },
    );
    if (!exception) throw new ScheduleError("Exception not found.", 404);
    return { exception, conflicts: await this.findConflicts(data) };
  };

  deleteException = async (id: string) => {
    if (!mongoose.isValidObjectId(id)) throw new ScheduleError("Invalid exception id.");
    const deleted = await ScheduleExceptionModel.findByIdAndDelete(id);
    if (!deleted) throw new ScheduleError("Exception not found.", 404);
    return deleted;
  };

  /** Marcações CONFIRMED de hoje em diante afetadas por uma exceção (aviso; nada é cancelado). */
  findConflicts = async (data: ExceptionInput) => {
    if (data.type === "OPEN") return [];
    const today = nowInStudio().date;
    const from = data.startDate > today ? data.startDate : today;
    const appointments = await AppointmentModel.find({
      status: "CONFIRMED",
      date: { $gte: from, $lte: data.endDate },
      ...(data.professionalId ? { professionalId: data.professionalId } : {}),
    })
      .sort({ date: 1, time: 1 })
      .populate("serviceId professionalId");

    return appointments
      .filter((appt) => {
        if (data.type === "CLOSED") return true;
        const start = toMinutes(appt.time);
        const end = start + ((appt.serviceId as any)?.duration ?? 0);
        return data.ranges.some((r) => start < toMinutes(r.to) && end > toMinutes(r.from));
      })
      .map(toConflict);
  };
}

// -----------------------------------------------------------------------------
// Auxiliares
// -----------------------------------------------------------------------------

/** Dados de uma marcação em conflito (com serviceId e professionalId já populados). */
const toConflict = (appt: IAppointment) => ({
  _id: appt._id,
  date: appt.date,
  time: appt.time,
  customerName: appt.customerName,
  customerPhone: appt.customerPhone,
  serviceName: (appt.serviceId as any)?.name as string | undefined,
  professionalName: (appt.professionalId as any)?.name as string | undefined,
});

interface ExceptionInput {
  professionalId: Types.ObjectId | null;
  startDate: string;
  endDate: string;
  type: ExceptionType;
  ranges: TimeRange[];
  periods: Period[];
  reason: string;
}

const toObjectIdOrUndefined = (id?: string) =>
  id && mongoose.isValidObjectId(id) ? new Types.ObjectId(id) : undefined;

const sortPeriods = (periods: Period[]) =>
  [...periods].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));

const toPeriod = ({ start, lastStart, lastStartLong }: Period): Period =>
  lastStartLong ? { start, lastStart, lastStartLong } : { start, lastStart };

/** Converte o documento (subdocs Mongoose ou lean) num WeeklySchedule simples. */
function normalizeWeekly(weekly: any): WeeklySchedule {
  return Object.fromEntries(
    WEEKDAYS.map((d) => [
      d,
      (weekly?.[d] ?? []).map(toPeriod),
    ]),
  ) as WeeklySchedule;
}

/** Horário de um "dia útil normal": o primeiro dia não vazio de terça a segunda. */
function defaultWorkday(base: WeeklySchedule): Period[] {
  for (const d of ["2", "3", "4", "5", "6", "0", "1"] as const) {
    if (base[d]?.length) return base[d];
  }
  return DEFAULT_WEEKLY["2"];
}

/** Fechado = sem períodos, ou com todas as horas de início cobertas por bloqueios. */
function isFullyClosed(day: ResolvedDay): boolean {
  const blocks = day.blocks.map((b) => ({ from: toMinutes(b.from), to: toMinutes(b.to) }));
  return day.periods.every((p) => {
    for (let t = toMinutes(p.start); t <= toMinutes(p.lastStart); t++) {
      if (!blocks.some((b) => b.from <= t && t < b.to)) return false;
    }
    return true;
  });
}

function validatePeriods(value: unknown, label: string): Period[] {
  if (!Array.isArray(value)) throw new ScheduleError(`${label}: expected an array of periods.`);
  const periods = value.map((p, i) => {
    if (!isValidTime(p?.start) || !isValidTime(p?.lastStart)) {
      throw new ScheduleError(`${label}[${i}]: start and lastStart must be HH:mm.`);
    }
    if (toMinutes(p.start) > toMinutes(p.lastStart)) {
      throw new ScheduleError(`${label}[${i}]: start must be before lastStart.`);
    }
    if (p.lastStartLong) {
      if (!isValidTime(p.lastStartLong)) {
        throw new ScheduleError(`${label}[${i}]: lastStartLong must be HH:mm.`);
      }
      if (
        toMinutes(p.lastStartLong) < toMinutes(p.start) ||
        toMinutes(p.lastStartLong) > toMinutes(p.lastStart)
      ) {
        throw new ScheduleError(`${label}[${i}]: lastStartLong must be between start and lastStart.`);
      }
    }
    return toPeriod(p);
  });
  const sorted = sortPeriods(periods);
  for (let i = 1; i < sorted.length; i++) {
    if (toMinutes(sorted[i].start) <= toMinutes(sorted[i - 1].lastStart)) {
      throw new ScheduleError(`${label}: periods overlap.`);
    }
  }
  return sorted;
}

function validateRanges(value: unknown): TimeRange[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ScheduleError("BLOCK needs at least one range { from, to }.");
  }
  return value.map((r, i) => {
    if (!isValidTime(r?.from) || !isValidTime(r?.to)) {
      throw new ScheduleError(`ranges[${i}]: from and to must be HH:mm.`);
    }
    if (toMinutes(r.from) >= toMinutes(r.to)) {
      throw new ScheduleError(`ranges[${i}]: from must be before to.`);
    }
    return { from: r.from, to: r.to };
  });
}

function validateWeekly(value: unknown): WeeklySchedule {
  if (!value || typeof value !== "object") {
    throw new ScheduleError("weekly must be an object with keys 0 (Sunday) to 6 (Saturday).");
  }
  const input = value as Record<string, unknown>;
  return Object.fromEntries(
    WEEKDAYS.map((d) => [d, validatePeriods(input[d] ?? [], `weekly.${d}`)]),
  ) as WeeklySchedule;
}

async function validateExceptionInput(input: unknown): Promise<ExceptionInput> {
  const body = (input ?? {}) as Record<string, any>;

  if (!EXCEPTION_TYPES.includes(body.type)) {
    throw new ScheduleError(`type must be one of ${EXCEPTION_TYPES.join(", ")}.`);
  }
  if (!isValidDate(body.startDate)) throw new ScheduleError("startDate must be yyyy-MM-dd.");
  const endDate = body.endDate ?? body.startDate;
  if (!isValidDate(endDate)) throw new ScheduleError("endDate must be yyyy-MM-dd.");
  if (endDate < body.startDate) throw new ScheduleError("endDate must be on or after startDate.");
  if (endDate > addDays(body.startDate, MAX_RANGE_DAYS)) {
    throw new ScheduleError(`An exception can span at most ${MAX_RANGE_DAYS} days.`);
  }

  let professionalId: Types.ObjectId | null = null;
  if (body.professionalId) {
    if (!mongoose.isValidObjectId(body.professionalId)) {
      throw new ScheduleError("Invalid professionalId.");
    }
    const exists = await ProfessionalModel.exists({ _id: body.professionalId });
    if (!exists) throw new ScheduleError("Professional not found.", 404);
    professionalId = new Types.ObjectId(String(body.professionalId));
  }

  const type = body.type as ExceptionType;
  const ranges = type === "BLOCK" ? validateRanges(body.ranges) : [];
  const periods = type === "OPEN" ? validatePeriods(body.periods ?? [], "periods") : [];

  if (body.reason !== undefined && (typeof body.reason !== "string" || body.reason.length > 200)) {
    throw new ScheduleError("reason must be a string up to 200 characters.");
  }

  return {
    professionalId,
    startDate: body.startDate,
    endDate,
    type,
    ranges,
    periods,
    reason: body.reason?.trim() ?? "",
  };
}

export default new ScheduleService();
