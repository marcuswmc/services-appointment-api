import mongoose, { Schema, Document } from "mongoose";
import { WeeklySchedule, WeeklyScheduleSchema } from "./scheduleTypes";

export interface IProfessional extends Document {
  name: string;
  services: mongoose.Types.ObjectId[];
  image?: string;
  /** Horário semanal próprio; null = usa o horário do estúdio. */
  weeklySchedule?: WeeklySchedule | null;
}

const ProfessionalSchema = new Schema({
  name: { type: String, required: true },
  services: [{ type: mongoose.Schema.Types.ObjectId, ref: "Service" }],
  image: { type: String },
  weeklySchedule: { type: WeeklyScheduleSchema, default: null },
});

export default mongoose.model<IProfessional>("Professional", ProfessionalSchema);
