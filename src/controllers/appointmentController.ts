import { Request, Response } from "express";
import AppointmentService from "../services/appointmentService";
import MissedAppointmentService from "../services/missedAppointmentService";
import { IAppointment } from "../models/appointmentModel";
import { ScheduleError } from "../services/scheduleService";

class AppointmentController {
  getAll = async (req: Request, res: Response) => {
    try {
      const appointments: IAppointment[] | undefined =
        await AppointmentService.getAll();
      res.json(appointments);
    } catch (error) {
      res.status(500).json({ message: "Failed to get appointments" });
    }
  };

  getById = async (req: Request, res: Response) => {
    try {
      const appointment: IAppointment | null = await AppointmentService.getById(
        req.params.id
      );
      if (!appointment) {
        res.status(404).json({ message: "Appointment not found" });
        return;
      }

      res.json(appointment);
    } catch (error) {
      res.status(500).json({ message: "Failed to get appointment" });
    }
  };

  create = async (req: Request, res: Response) => {
    try {
      // Só aceita os campos que o cliente pode definir (status, isMissed, cancelToken ficam com os valores do servidor)
      const {
        customerName,
        customerEmail,
        customerPhone,
        serviceId,
        professionalId,
        date,
        time,
      } = req.body;
      const newAppointment = await AppointmentService.create({
        customerName,
        customerEmail,
        customerPhone,
        serviceId,
        professionalId,
        date,
        time,
      } as IAppointment);
      res.status(201).json(newAppointment);
    } catch (error: any) {
      // Horário ocupado, dia fechado, dados inválidos: resposta esperada, não é uma falha do servidor
      if (error instanceof ScheduleError) {
        res.status(error.status).json({
          message: "Failed to create appointment",
          error: error.message,
        });
        return;
      }
      console.error("Failed to create appointment:", error);
      res.status(500).json({
        message: "Failed to create appointment",
        error: error.message,
      });
    }
  };

  updateStatus = async (req: Request, res: Response) => {
    try {
      const { status } = req.body;
      const { id } = req.params;

      if (!["CANCELED", "FINISHED"].includes(status)) {
        res.status(400).json({ message: "Invalid status" });
        return;
      }

      const updatedAppointment = await AppointmentService.updateStatus(
        id,
        status
      );

      if (!updatedAppointment) {
        res.status(404).json({ message: "Appointment not found" });
        return;
      }

      res.json(updatedAppointment);
    } catch (error) {
      res.status(500).json({ message: "Failed to update appointment status" });
    }
  };

  cancelByToken = async (req: Request, res: Response) => {
    try {
      const { token } = req.params;
      const appointment = await AppointmentService.getByCancelToken(token);

      if (!appointment) {
        res
          .status(404)
          .json({ message: "Appointment not found or already canceled" });
        return;
      }

      // Pergunta ao usuário antes de cancelar
      res.json({
        message: "Are you sure you want to cancel this appointment?",
        appointmentDetails: {
          date: appointment?.date,
          time: appointment?.time,
          serviceName: (appointment?.serviceId as any).name,
          professionalName: (appointment?.professionalId as any).name,
        },
        confirmCancel: `${process.env.BACKEND_URL}/appointment/cancel/confirm/${token}`,
      });
    } catch (error) {
      res
        .status(500)
        .json({ message: "Failed to process cancellation request" });
    }
  };

  confirmCancelByToken = async (req: Request, res: Response) => {
    try {
      const { token } = req.params;
      const canceledAppointment = await AppointmentService.cancelByToken(token);

      if (!canceledAppointment) {
        res
          .status(404)
          .json({ message: "Appointment not found or already canceled" });
        return;
      }

      res.json({ message: "Appointment successfully canceled" });
    } catch (error) {
      res.status(500).json({ message: "Failed to cancel appointment" });
    }
  };

  getMissed = async (_req: Request, res: Response) => {
    try {
      res.json(await MissedAppointmentService.getAll());
    } catch (error) {
      console.error("Falha ao obter as faltas:", error);
      res.status(500).json({ message: "Falha ao obter as faltas" });
    }
  };

  searchMissedCandidates = async (req: Request, res: Response) => {
    try {
      const search =
        typeof req.query.search === "string" ? req.query.search.trim() : "";
      if (search.length < 2) {
        res
          .status(400)
          .json({ message: "Escreva pelo menos 2 caracteres para pesquisar." });
        return;
      }

      res.json(await MissedAppointmentService.findCandidates(search));
    } catch (error) {
      console.error("Falha ao pesquisar marcações:", error);
      res.status(500).json({ message: "Falha ao pesquisar marcações" });
    }
  };

  toggleMissedFlag = async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { isMissed } = req.body;

      if (typeof isMissed !== "boolean") {
        res.status(400).json({
          message: "Valor inválido para 'isMissed'. Deve ser true ou false.",
        });
        return;
      }

      const appointment = await AppointmentService.getById(id);
      if (!appointment) {
        res.status(404).json({ message: "Agendamento não encontrado" });
        return;
      }

      if (isMissed && MissedAppointmentService.isInFuture(appointment)) {
        res.status(400).json({
          message: "Só é possível marcar falta a partir do dia da marcação.",
        });
        return;
      }

      res.json(await MissedAppointmentService.setMissed(id, isMissed));
    } catch (error: any) {
      console.error("Falha ao alternar a flag de falta:", error);
      res.status(500).json({
        message: "Falha ao alternar a flag de falta",
        error: error.message,
      });
    }
  };

  getMissedByEmail = async (req: Request, res: Response) => {
    try {
      const { email } = req.params;
      const missedCount = await MissedAppointmentService.countByEmail(email);
      res.json({ email, missedCount });
    } catch (error: any) {
      console.error("Falha ao obter agendamentos perdidos por email:", error);
      res.status(500).json({
        message: "Falha ao obter agendamentos perdidos por email",
        error: error.message,
      });
    }
  };

  resetMissedCount = async (req: Request, res: Response) => {
    try {
      const { customerEmail } = req.params;
      const modifiedCount = await MissedAppointmentService.resetByEmail(
        customerEmail
      );
      res.json({
        message: `Flags de falta redefinidas com sucesso para ${customerEmail}. ${modifiedCount} agendamentos atualizados.`,
        updatedCount: modifiedCount,
      });
    } catch (error: any) {
      console.error("Falha ao redefinir as flags de falta:", error);
      res.status(500).json({
        message: "Falha ao redefinir as flags de falta",
        error: error.message,
      });
    }
  };
}

export default new AppointmentController();
