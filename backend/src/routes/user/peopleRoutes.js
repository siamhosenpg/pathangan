import express from "express";
import { getPeople } from "../../controllers/user/peopleController.js";
import { protect } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import { getPeopleSchema } from "../../validations/user.validation.js";

const router = express.Router();

// 🔐 Get people suggestions (login required)
router.get("/suggestions", protect, validate(getPeopleSchema), getPeople);

export default router;
