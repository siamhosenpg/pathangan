import express from "express";
import { protect, optionalAuth } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import {
  createAnswer,
  getAnswersByQuestion,
  getAnswerById,
  updateAnswer,
  deleteAnswer,
  markBestAnswer,
  voteAnswer,
  getMyAnswers,
  getAnswerCount,
} from "../../controllers/answer/answerController.js";
import {
  getMyAnswersSchema,
  answerCountSchema,
  getAnswersByQuestionSchema,
  answerIdSchema,
  createAnswerSchema,
  updateAnswerSchema,
  voteAnswerSchema,
} from "../../validations/answer.validation.js";

const router = express.Router();

router.get("/my", protect, validate(getMyAnswersSchema), getMyAnswers);
router.get(
  "/question/:questionId/count",
  optionalAuth,
  validate(answerCountSchema),
  getAnswerCount,
);
router.get(
  "/question/:questionId",
  optionalAuth,
  validate(getAnswersByQuestionSchema),
  getAnswersByQuestion,
);
router.get("/:answerId", optionalAuth, validate(answerIdSchema), getAnswerById);

router.post(
  "/question/:questionId",
  protect,
  validate(createAnswerSchema),
  createAnswer,
);

router.put("/:answerId", protect, validate(updateAnswerSchema), updateAnswer);
router.delete("/:answerId", protect, validate(answerIdSchema), deleteAnswer);
router.patch(
  "/:answerId/best",
  protect,
  validate(answerIdSchema),
  markBestAnswer,
);
router.patch(
  "/:answerId/vote",
  protect,
  validate(voteAnswerSchema),
  voteAnswer,
);

export default router;
