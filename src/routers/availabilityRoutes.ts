import { Router } from "express";
import AvailabilityController from "../controllers/availabilityController";

const router = Router();
router.get("/availability", AvailabilityController.getSlots);
router.get("/availability/days", AvailabilityController.getClosedDays);
export default router;
