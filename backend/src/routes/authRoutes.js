import express from "express";
import rateLimit from "express-rate-limit";
import {
  register,
  login,
  getMe,
  logout,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
} from "../controllers/authController.js";
import {
  getSessions,
  logoutSession,
  logoutOtherSessions,
  changePassword,
} from "../controllers/sessionController.js";

import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from "../validations/auth.validation.js";
import {
  sessionIdSchema,
  changePasswordSchema,
} from "../validations/session.validation.js";

const router = express.Router();

// চুরি হওয়া token দিয়ে বর্তমান পাসওয়ার্ড আন্দাজ ঠেকাতে
const passwordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user.id,
  message: { message: "Too many attempts, please try again later." },
});

router.post("/register", validate(registerSchema), register);
router.post("/login", validate(loginSchema), login);

router.post("/verify-email", validate(verifyEmailSchema), verifyEmail);
router.post(
  "/resend-verification",
  validate(resendVerificationSchema),
  resendVerification,
);
router.post("/forgot-password", validate(forgotPasswordSchema), forgotPassword);
router.post("/reset-password", validate(resetPasswordSchema), resetPassword);

router.get("/me", protect, getMe);
router.post("/logout", optionalAuth, logout);

router.get("/sessions", protect, getSessions);
router.delete("/sessions/others", protect, logoutOtherSessions);
router.delete(
  "/sessions/:sessionId",
  protect,
  validate(sessionIdSchema),
  logoutSession,
);
router.post(
  "/change-password",
  protect,
  passwordLimiter,
  validate(changePasswordSchema),
  changePassword,
);

export default router;
