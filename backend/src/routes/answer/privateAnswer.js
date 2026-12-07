// routes/privateAnswer/privateAnswerRoutes.js
import express from "express";
import {
  createPrivateAnswer,
  getPrivateAnswerByQuestion,
  editPrivateAnswer,
  deletePrivateAnswer,
} from "../../controllers/privateAnswer/privateAnswerController.js";
import { protect } from "../../middleware/auth.js";
import { validate } from "../../middleware/validate.js";
import {
  createPrivateAnswerSchema,
  getPrivateAnswerSchema,
  editPrivateAnswerSchema,
  deletePrivateAnswerSchema,
} from "../../validations/privateAnswer.validation.js";

const router = express.Router();

router.post(
  "/:questionId",
  protect,
  validate(createPrivateAnswerSchema),
  createPrivateAnswer,
);
router.get(
  "/:questionId",
  protect,
  validate(getPrivateAnswerSchema),
  getPrivateAnswerByQuestion,
);
router.patch(
  "/:answerId",
  protect,
  validate(editPrivateAnswerSchema),
  editPrivateAnswer,
);
router.delete(
  "/:answerId",
  protect,
  validate(deletePrivateAnswerSchema),
  deletePrivateAnswer,
);

export default router;
