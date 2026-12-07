import express from "express";
import imageUpload from "../middleware/profileupload.js";
import {
  getUsers,
  getUserByUsername,
  updateUser,
  deleteUser,
  savePushToken,
  removePushToken,
  acceptTerms,
} from "../controllers/usercontrol.js";

import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  getUsersSchema,
  getUserByUsernameSchema,
  updateUserSchema,
  deleteUserSchema,
  pushTokenSchema,
  acceptTermsSchema,
} from "../validations/user.validation.js";

const router = express.Router();

router.get("/user", optionalAuth, validate(getUsersSchema), getUsers);
router.get(
  "/user/:username",
  optionalAuth,
  validate(getUserByUsernameSchema),
  getUserByUsername,
);

// ক্রম গুরুত্বপূর্ণ: protect → multer (body parse) → validate → controller
router.put(
  "/user/:userid",
  protect,
  imageUpload.fields([
    { name: "profileImage", maxCount: 1 },
    { name: "coverImage", maxCount: 1 },
  ]),
  validate(updateUserSchema),
  updateUser,
);

router.delete("/user/:userid", protect, validate(deleteUserSchema), deleteUser);

router.post("/push-token", protect, validate(pushTokenSchema), savePushToken);
router.delete("/push-token", protect, removePushToken);
router.post("/accept-terms", protect, validate(acceptTermsSchema), acceptTerms);

export default router;
