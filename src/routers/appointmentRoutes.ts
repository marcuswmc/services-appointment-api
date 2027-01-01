import { Router } from "express";
import AppointmentController from "../controllers/appointmentController";
import { checkRole } from "../middlewares/authMiddleware";


const router = Router();
const staffOnly = checkRole(["ADMIN", "USER"]);

router.get("/appointments", staffOnly, AppointmentController.getAll);
router.get("/appointment/:id", staffOnly, AppointmentController.getById);
router.post("/appointment/create", AppointmentController.create);
router.patch("/appointment/:id", staffOnly, AppointmentController.updateStatus);
router.get("/appointment/cancel/:token", AppointmentController.cancelByToken);
router.post("/appointment/cancel/confirm/:token", AppointmentController.confirmCancelByToken);
router.get("/appointments/missed", staffOnly, AppointmentController.getMissed);
router.get("/appointments/missed-candidates", staffOnly, AppointmentController.searchMissedCandidates);
router.get("/appointments/missed/:email", staffOnly, AppointmentController.getMissedByEmail);
router.patch("/appointment/toggle-missed/:id", staffOnly, AppointmentController.toggleMissedFlag);
router.patch("/appointments/reset-missed-count/:customerEmail", staffOnly, AppointmentController.resetMissedCount);



export default router;