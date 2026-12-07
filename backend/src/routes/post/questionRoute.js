import express from "express";
import {
  getAllQuestions,
  getQuestionsByUserId,
  getQuestionById,
} from "../../controllers/post/questionPostController.js";
import { optionalProtect } from "../../middleware/optionalProtect.js";
import { validate } from "../../middleware/validate.js";
import {
  getAllQuestionsSchema,
  getQuestionsByUserIdSchema,
  getQuestionByIdSchema,
} from "../../validations/questionPost.validation.js";

const router = express.Router();

router.get(
  "/",
  optionalProtect,
  validate(getAllQuestionsSchema),
  getAllQuestions,
);
router.get(
  "/user/:userid",
  optionalProtect,
  validate(getQuestionsByUserIdSchema),
  getQuestionsByUserId,
);
router.get(
  "/:id",
  optionalProtect,
  validate(getQuestionByIdSchema),
  getQuestionById,
);

export default router;
