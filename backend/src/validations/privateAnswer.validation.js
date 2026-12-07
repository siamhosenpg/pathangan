import { z } from "zod";
import { idField } from "./common.js";
import { answerTextField } from "./answer.validation.js";

const questionIdParam = z.object({ questionId: idField("question ID") });
const answerIdParam = z.object({ answerId: idField("answer ID") });

const PRIVATE_ANSWER_MAX = 2000;

// POST /private-answers/:questionId
export const createPrivateAnswerSchema = {
  params: questionIdParam,
  body: z.object({ text: answerTextField(PRIVATE_ANSWER_MAX) }).strict(),
};

// GET /private-answers/:questionId
export const getPrivateAnswerSchema = { params: questionIdParam };

// PATCH /private-answers/:answerId
export const editPrivateAnswerSchema = {
  params: answerIdParam,
  body: z.object({ text: answerTextField(PRIVATE_ANSWER_MAX) }).strict(),
};

// DELETE /private-answers/:answerId
export const deletePrivateAnswerSchema = { params: answerIdParam };
