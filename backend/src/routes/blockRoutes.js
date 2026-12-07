import express from "express";
import { protect } from "../middleware/auth.js"; // তোমার path অনুযায়ী
import { validate } from "../middleware/validate.js";
import {
  blockUser,
  unblockUser,
  getBlockedUsers,
  getBlockStatus,
} from "../controllers/blockController.js";
import {
  blockUserIdSchema,
  getBlockedUsersSchema,
} from "../validations/block.validation.js";

const router = express.Router();

router.get("/", protect, validate(getBlockedUsersSchema), getBlockedUsers);
router.get(
  "/status/:userId",
  protect,
  validate(blockUserIdSchema),
  getBlockStatus,
);
router.post("/:userId", protect, validate(blockUserIdSchema), blockUser);
router.delete("/:userId", protect, validate(blockUserIdSchema), unblockUser);

export default router;
