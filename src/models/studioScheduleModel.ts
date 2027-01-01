import mongoose, { Schema, Document } from "mongoose";
import { WeeklySchedule, WeeklyScheduleSchema } from "./scheduleTypes";

/** Horário semanal do estúdio (documento único). */
export interface IStudioSchedule extends Document {
  timezone: string;
  weekly: WeeklySchedule;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const StudioScheduleSchema = new Schema(
  {
    timezone: { type: String, default: "Europe/Lisbon" },
    weekly: { type: WeeklyScheduleSchema, required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

export default mongoose.model<IStudioSchedule>("StudioSchedule", StudioScheduleSchema);
