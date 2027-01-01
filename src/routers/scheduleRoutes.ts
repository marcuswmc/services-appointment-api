import { Router } from "express";
import ScheduleController from "../controllers/scheduleController";
import { checkRole } from "../middlewares/authMiddleware";

const router = Router();
const staffOnly = checkRole(["ADMIN", "USER"]);
const adminOnly = checkRole(["ADMIN"]);

// Horário semanal (ver decisions/0001: só ADMIN edita)
router.get("/schedule/studio", staffOnly, ScheduleController.getStudio);
router.put("/schedule/studio", adminOnly, ScheduleController.updateStudio);
router.put("/professional/:id/schedule", adminOnly, ScheduleController.updateProfessional);

// Bloqueios e exceções (ADMIN e equipa)
router.get("/schedule/exceptions", staffOnly, ScheduleController.listExceptions);
router.post("/schedule/exceptions", staffOnly, ScheduleController.createException);
router.post("/schedule/exceptions/preview", staffOnly, ScheduleController.previewException);
router.put("/schedule/exceptions/:id", staffOnly, ScheduleController.updateException);
router.delete("/schedule/exceptions/:id", staffOnly, ScheduleController.deleteException);

export default router;
