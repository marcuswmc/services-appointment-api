import { Request, Response } from "express";
import AppointmentService from "../services/appointmentService";
import ScheduleService, { ScheduleError } from "../services/scheduleService";

const sendError = (res: Response, err: any, fallback: string) => {
  if (err instanceof ScheduleError) {
    res.status(err.status).json({ message: err.message });
    return;
  }
  res.status(500).json({ message: fallback, error: err?.message });
};

class AvailabilityController {
  /** GET /availability?professionalId&serviceId&date → ["09:30", "10:15", ...] */
  getSlots = async (req: Request, res: Response) => {
    const { professionalId, serviceId, date } = req.query as Record<string, string | undefined>;
    if (!professionalId || !serviceId || !date) {
      res.status(400).json({ message: "professionalId, serviceId and date are required." });
      return;
    }

    try {
      const slots = await AppointmentService.computeAvailableSlots(professionalId, serviceId, date);
      res.json(slots);
    } catch (err: any) {
      sendError(res, err, "Erro ao calcular disponibilidade");
    }
  };

  /** GET /availability/days?professionalId&month=yyyy-MM → { closedDates: ["2026-12-25", ...] } */
  getClosedDays = async (req: Request, res: Response) => {
    const { professionalId, month } = req.query as Record<string, string | undefined>;
    if (!professionalId || !month) {
      res.status(400).json({ message: "professionalId and month are required." });
      return;
    }

    try {
      const closedDates = await ScheduleService.getClosedDates(professionalId, month);
      res.json({ month, closedDates });
    } catch (err: any) {
      sendError(res, err, "Erro ao calcular dias fechados");
    }
  };
}

export default new AvailabilityController();
