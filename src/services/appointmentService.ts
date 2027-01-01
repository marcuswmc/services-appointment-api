import AppointmentModel, { IAppointment } from "../models/appointmentModel";
import ServiceModel from "../models/servicesModel";
import ProfessionalModel from "../models/professionalModel";
import { Types } from "mongoose";
import {
  sendConfirmationEmail,
  sendAdminNotificationEmail,
  sendCancellationEmail,
  sendFailedBookingEmail,
} from "../services/emailService";
import ScheduleService, { ScheduleError } from "./scheduleService";
import { lastStartFor } from "../models/scheduleTypes";
import { isValidDate, nowInStudio, toMinutes, toTimeString } from "../utils/time";

class AppointmentService {
  getAll = async (): Promise<IAppointment[]> => {
    return AppointmentModel.find().populate("serviceId professionalId");
  };

  getById = async (id: string): Promise<IAppointment | null> => {
    return AppointmentModel.findById(id).populate("serviceId professionalId");
  };

  create = async (data: IAppointment): Promise<IAppointment> => {
    const { serviceId, professionalId, date, time, customerEmail, customerName } = data;

    const service = await ServiceModel.findById(serviceId);
    if (!service) throw new ScheduleError("Service not found.", 404);
    const duration = service.duration;

    const professional = await ProfessionalModel.findById(professionalId);
    if (!professional) throw new ScheduleError("Professional not found.", 404);

    // Mesma lógica que alimenta os horários do site: agenda, bloqueios, marcações e horas passadas
    const availableSlots = await this.computeAvailableSlots(
      String(professionalId),
      String(serviceId),
      date
    );
    if (!availableSlots.includes(time)) {
      const existing = await AppointmentModel.find({
        professionalId: new Types.ObjectId(professionalId),
        date,
        status: "CONFIRMED",
      }).populate("serviceId");
      if (this.hasTimeConflict(existing, time, duration)) {
        throw new ScheduleError("Professional is already booked for this time.", 409);
      }
      throw new ScheduleError("Selected time is not available.", 409);
    }

    const updatedExisting = await AppointmentModel.find({
      professionalId: new Types.ObjectId(professionalId),
      date,
      status: "CONFIRMED",
    }).populate("serviceId");

    if (this.hasTimeConflict(updatedExisting, time, duration)) {
      await sendFailedBookingEmail(customerEmail, {
        date,
        time,
        professionalName: professional.name,
      });
      throw new ScheduleError("Time slot has been taken while processing. User notified via email.", 409);
    }

    const appointment = await AppointmentModel.create(data);
    appointment.cancelToken = new Types.ObjectId();
    await appointment.save();

    const siteUrl = process.env.SITE_URL || "https://sattis.me";
    const cancelLink = `${siteUrl}/cancel/${appointment.cancelToken}`;
    const details = {
      date,
      time,
      serviceName: service.name,
      professionalName: professional.name,
      cancelLink,
    };

    await sendConfirmationEmail(customerEmail, details);
    await sendAdminNotificationEmail({ customerName, ...details });

    return appointment;
  };

  updateStatus = async (
    id: string,
    status: string
  ): Promise<IAppointment | null> => {
    const updated = await AppointmentModel.findByIdAndUpdate(
      id,
      { status },
      { new: true }
    ).populate("serviceId professionalId");

    if (!updated) return null;

    if (status === "CANCELED") {
      const details = {
        date: updated.date,
        time: updated.time,
        serviceName: (updated.serviceId as any).name,
        professionalName: (updated.professionalId as any).name,
      };
      await sendCancellationEmail(updated.customerEmail, details);
    }

    return updated;
  };

  toggleMissedFlag = async (
    id: string,
    isMissed: boolean
  ): Promise<IAppointment | null> => {
    const updated = await AppointmentModel.findByIdAndUpdate(
      id,
      { isMissed: isMissed },
      { new: true }
    ).populate("serviceId professionalId");
    return updated;
  };

  countMissedAppointmentsByEmail = async (email: string): Promise<number> => {
    const count = await AppointmentModel.countDocuments({
      customerEmail: email,
      isMissed: true,
    });
    return count;
  };

  resetMissedCount = async (customerEmail: string): Promise<number> => {
    const result = await AppointmentModel.updateMany(
      { customerEmail: customerEmail, isMissed: true },
      { isMissed: false }
    );
    return result.modifiedCount;
  };


  getByCancelToken = async (token: string): Promise<IAppointment | null> => {
    return AppointmentModel.findOne({ cancelToken: token }).populate("serviceId professionalId");
  };

  cancelByToken = async (token: string): Promise<IAppointment | null> => {
    const appt = await AppointmentModel.findOneAndUpdate(
      { cancelToken: token, status: "CONFIRMED" },
      { status: "CANCELED" },
      { new: true }
    ).populate("serviceId professionalId");

    if (!appt) return null;

    const details = {
      date: appt.date,
      time: appt.time,
      serviceName: (appt.serviceId as any).name,
      professionalName: (appt.professionalId as any).name,
    };
    await sendCancellationEmail(appt.customerEmail, details);
    return appt;
  };

  /**
   * Horários livres de um profissional para um serviço numa data.
   * Os períodos e bloqueios vêm da agenda (ScheduleService.resolveDay); os slots avançam
   * de `duration` em `duration` a partir do início de cada período (ou do fim de cada ocupação).
   */
  computeAvailableSlots = async (
    professionalId: string,
    serviceId: string,
    date: string
  ): Promise<string[]> => {
    if (!isValidDate(date)) throw new ScheduleError("Invalid date (expected yyyy-MM-dd).");
    const now = nowInStudio();
    if (date < now.date) return [];

    const service = await ServiceModel.findById(serviceId);
    if (!service) throw new ScheduleError("Service not found", 404);
    const duration = service.duration;

    const day = await ScheduleService.resolveDay(professionalId, date);
    if (day.periods.length === 0) return [];

    const apps = await AppointmentModel.find({
      professionalId: new Types.ObjectId(professionalId),
      date,
      status: "CONFIRMED",
    }).populate("serviceId");

    // Marcações e bloqueios da agenda contam da mesma forma: tempo ocupado
    const busy = [
      ...apps.map((appt) => {
        const d = (appt.serviceId as any).duration as number;
        const start = toMinutes(appt.time);
        return { start, end: start + d };
      }),
      ...day.blocks.map((b) => ({ start: toMinutes(b.from), end: toMinutes(b.to) })),
    ].sort((a, b) => a.start - b.start);

    const slots: string[] = [];

    for (const period of day.periods) {
      const periodStart = toMinutes(period.start);
      const lastStart = toMinutes(lastStartFor(period, duration));

      let cursor = periodStart;
      const periodBusy = busy.filter((i) => i.start < lastStart && i.end > periodStart);

      for (const iv of periodBusy) {
        this.pushSlots(cursor, iv.start, duration, slots, busy, lastStart, apps);
        // Um bloqueio pode conter uma marcação: nunca voltar atrás
        cursor = Math.max(cursor, iv.end);
      }

      this.pushSlotsIncludingEnd(cursor, lastStart, duration, slots, busy, apps);
    }

    const result = Array.from(new Set(slots)).sort((a, b) => toMinutes(a) - toMinutes(b));
    // Hoje: só horas que ainda não passaram (no fuso do estúdio)
    return date === now.date ? result.filter((t) => toMinutes(t) > now.minutes) : result;
  };

  private pushSlots(
    gapStart: number,
    gapEnd: number,
    duration: number,
    slots: string[],
    busy: { start: number; end: number }[],
    maxEnd: number,
    existingAppointments: IAppointment[]
  ) {
    let cursor = gapStart;
    const effectiveEnd = Math.min(gapEnd, maxEnd);

    while (cursor <= effectiveEnd) {
      const timeStr = toTimeString(cursor);
      if (
        this.isSlotAvailable(cursor, duration, busy) &&
        !this.hasTimeConflict(existingAppointments, timeStr, duration)
      ) {
        slots.push(timeStr);
      }
      cursor += duration;
    }
  }

  private pushSlotsIncludingEnd(
    gapStart: number,
    gapEnd: number,
    duration: number,
    slots: string[],
    busy: { start: number; end: number }[],
    existingAppointments: IAppointment[]
  ) {
    let cursor = gapStart;
    while (cursor <= gapEnd) {
      const timeStr = toTimeString(cursor);
      if (
        this.isSlotAvailable(cursor, duration, busy) &&
        !this.hasTimeConflict(existingAppointments, timeStr, duration)
      ) {
        slots.push(timeStr);
      }
      cursor += duration;
    }
  }

  private hasTimeConflict(
    appts: IAppointment[],
    newTime: string,
    newDur: number
  ): boolean {
    const start = toMinutes(newTime);
    const end = start + newDur;
    return appts.some((appt) => {
      const d = (appt.serviceId as any).duration as number;
      const s = toMinutes(appt.time);
      const e = s + d;
      return !(end <= s || start >= e);
    });
  }

  private isSlotAvailable(
    start: number,
    duration: number,
    busy: { start: number; end: number }[]
  ): boolean {
    const end = start + duration;
    return !busy.some(({ start: bStart, end: bEnd }) => !(end <= bStart || start >= bEnd));
  }

}

export default new AppointmentService();
