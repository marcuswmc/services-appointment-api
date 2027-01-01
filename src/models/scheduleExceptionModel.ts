import mongoose, { Schema, Document } from "mongoose";
import { Period, PeriodSchema, TimeRange, TimeRangeSchema } from "./scheduleTypes";

export const EXCEPTION_TYPES = ["CLOSED", "BLOCK", "OPEN"] as const;
export type ExceptionType = (typeof EXCEPTION_TYPES)[number];

/**
 * Exceção à agenda, para o estúdio todo (professionalId = null) ou para um profissional.
 * - CLOSED: fechado nos dias indicados
 * - BLOCK:  indisponível nas faixas `ranges`
 * - OPEN:   aberto num dia normalmente fechado, com `periods` (vazio = horário de um dia útil normal)
 */
export interface IScheduleException extends Document {
  professionalId: mongoose.Types.ObjectId | null;
  startDate: string; // "yyyy-MM-dd"
  endDate: string; // "yyyy-MM-dd"
  type: ExceptionType;
  ranges: TimeRange[];
  periods: Period[];
  reason?: string;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ScheduleExceptionSchema = new Schema(
  {
    professionalId: { type: Schema.Types.ObjectId, ref: "Professional", default: null },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    type: { type: String, enum: EXCEPTION_TYPES, required: true },
    ranges: { type: [TimeRangeSchema], default: [] },
    periods: { type: [PeriodSchema], default: [] },
    reason: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

ScheduleExceptionSchema.index({ professionalId: 1, startDate: 1, endDate: 1 });

export default mongoose.model<IScheduleException>("ScheduleException", ScheduleExceptionSchema);
