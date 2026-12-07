import express from "express";
import {
  sendPrivateQuestion,
  getInbox,
  getSentQuestions,
  getPrivateQuestionPeople,
  getQuestionsWithUser,
  getPrivateQuestionById,
  editPrivateQuestion,
  updateQuestionStatus,
  getUnreadCount,
  deletePrivateQuestion,
} from "../controllers/privateQuestionController.js";
import { protect } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  sendPrivateQuestionSchema,
  getInboxSchema,
  getSentQuestionsSchema,
  getPrivateQuestionPeopleSchema,
  getQuestionsWithUserSchema,
  privateQuestionIdSchema,
  editPrivateQuestionSchema,
  updateQuestionStatusSchema,
} from "../validations/privateQuestion.validation.js";

const router = express.Router();

router.use(protect);

router.post("/", validate(sendPrivateQuestionSchema), sendPrivateQuestion);
router.get("/inbox", validate(getInboxSchema), getInbox);
router.get("/sent", validate(getSentQuestionsSchema), getSentQuestions);
router.get(
  "/people",
  validate(getPrivateQuestionPeopleSchema),
  getPrivateQuestionPeople,
); // কার কার সাথে প্রশ্ন আছে
router.get(
  "/with/:userId",
  validate(getQuestionsWithUserSchema),
  getQuestionsWithUser,
); // একজনের সাথে প্রশ্নগুলো
router.get("/unread-count", getUnreadCount);

// ⚠️ /:id সবসময় নিচে থাকবে
router.get("/:id", validate(privateQuestionIdSchema), getPrivateQuestionById);
router.patch(
  "/:id/status",
  validate(updateQuestionStatusSchema),
  updateQuestionStatus,
);
router.patch("/:id", validate(editPrivateQuestionSchema), editPrivateQuestion);
router.delete("/:id", validate(privateQuestionIdSchema), deletePrivateQuestion);

export default router;
