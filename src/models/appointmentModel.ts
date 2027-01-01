import mongoose, { Schema, Document } from "mongoose";

export interface IAppointment extends Document {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  serviceId: mongoose.Types.ObjectId;
  professionalId: mongoose.Types.ObjectId;
  date: string;
  time: string;
  status: "CONFIRMED" | "CANCELED" | "FINISHED";
  isMissed: boolean;
  canceledAt?: Date;
  canceledBy?: "STAFF" | "CUSTOMER";
  cancelToken: mongoose.Types.ObjectId;
}

const AppointmentSchema = new Schema({
  customerName: { type: String, required: true },
  customerEmail: { type: String, required: true },
  customerPhone: { type: String, required: true },
  serviceId: { type: mongoose.Schema.Types.ObjectId, ref: "Service", required: true },
  professionalId: { type: mongoose.Schema.Types.ObjectId, ref: "Professional", required: true },
  date: { type: String, required: true },
  time: { type: String, required: true },
  status: { type: String, enum: ["CONFIRMED", "CANCELED", "FINISHED"], default: "CONFIRMED" },
  isMissed: { type: Boolean, default: false },
  // Quando e por quem foi cancelada. Não existem nos cancelamentos anteriores a estes campos
  canceledAt: { type: Date },
  canceledBy: { type: String, enum: ["STAFF", "CUSTOMER"] },
  cancelToken: { type: mongoose.Schema.Types.ObjectId, unique: true },
});

export default mongoose.model<IAppointment>("Appointment", AppointmentSchema);
