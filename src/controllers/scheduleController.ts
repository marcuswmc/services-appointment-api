import { Request, Response } from "express";
import ScheduleService, { ScheduleError } from "../services/scheduleService";

const handle =
  (fn: (req: Request, res: Response) => Promise<void>, fallback: string) =>
  async (req: Request, res: Response) => {
    try {
      await fn(req, res);
    } catch (err: any) {
      if (err instanceof ScheduleError) {
        res.status(err.status).json({ message: err.message });
        return;
      }
      console.error(fallback, err);
      res.status(500).json({ message: fallback });
    }
  };

class ScheduleController {
  /** GET /schedule/studio → { weekly, isDefault } */
  getStudio = handle(async (_req, res) => {
    res.json(await ScheduleService.getStudioWeekly());
  }, "Failed to get studio schedule");

  /** PUT /schedule/studio { weekly } → { weekly, isDefault, conflicts } */
  updateStudio = handle(async (req, res) => {
    res.json(await ScheduleService.updateStudioWeekly(req.body?.weekly, req.user?.id));
  }, "Failed to update studio schedule");

  /** PUT /professional/:id/schedule { weeklySchedule } (null = usa o horário do estúdio) → { professional, conflicts } */
  updateProfessional = handle(async (req, res) => {
    if (!req.body || !("weeklySchedule" in req.body)) {
      throw new ScheduleError("weeklySchedule is required (use null to inherit the studio schedule).");
    }
    res.json(await ScheduleService.setProfessionalWeekly(req.params.id, req.body.weeklySchedule));
  }, "Failed to update professional schedule");

  /** GET /schedule/exceptions?from&to&professionalId (professionalId=studio → só do estúdio) */
  listExceptions = handle(async (req, res) => {
    res.json(await ScheduleService.listExceptions(req.query));
  }, "Failed to list schedule exceptions");

  /** POST /schedule/exceptions/preview → { conflicts } (não grava) */
  previewException = handle(async (req, res) => {
    res.json(await ScheduleService.previewException(req.body));
  }, "Failed to check schedule exception");

  /** POST /schedule/exceptions → 201 { exception, conflicts } */
  createException = handle(async (req, res) => {
    res.status(201).json(await ScheduleService.createException(req.body, req.user?.id));
  }, "Failed to create schedule exception");

  /** PUT /schedule/exceptions/:id → { exception, conflicts } */
  updateException = handle(async (req, res) => {
    res.json(await ScheduleService.updateException(req.params.id, req.body, req.user?.id));
  }, "Failed to update schedule exception");

  /** DELETE /schedule/exceptions/:id */
  deleteException = handle(async (req, res) => {
    res.json(await ScheduleService.deleteException(req.params.id));
  }, "Failed to delete schedule exception");
}

export default new ScheduleController();
