import express from "express";
import passport from "../config/passport.js";
import { validate } from "../middleware/validate.js";
import {
  googleCallback,
  googleMobileAuth,
} from "../controllers/googleAuthController.js";
import { googleMobileSchema } from "../validations/googleAuth.validation.js";

const router = express.Router();

// ── Web Flow ──────────────────────────────────────────────────────────────────

// Step 1: Google login page এ নিয়ে যাবে
// Frontend: <a href="/googleauth/google">Login with Google</a>
router.get(
  "/google",
  passport.authenticate("google", {
    scope: ["profile", "email"],
    session: false,
  }),
);

// Step 2: Google আবার এখানে ফিরে আসবে
router.get(
  "/google/callback",
  passport.authenticate("google", {
    session: false,
    failureRedirect: `${process.env.CLIENT_URL}/login?error=google_failed`,
  }),
  googleCallback,
);

// ── Mobile Flow ───────────────────────────────────────────────────────────────

// Expo app থেকে POST করবে — JWT ফিরে পাবে
router.post("/google/mobile", validate(googleMobileSchema), googleMobileAuth);

export default router;
