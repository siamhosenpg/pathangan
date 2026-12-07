import express from "express";
import {
  register,
  login,
  getMe,
  logout,
} from "../controllers/authController.js";

import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { registerSchema, loginSchema } from "../validations/auth.validation.js";

const router = express.Router();

router.post("/register", validate(registerSchema), register);
router.post("/login", validate(loginSchema), login);
router.get("/me", protect, getMe);
router.post("/logout", optionalAuth, logout);

export default router;
