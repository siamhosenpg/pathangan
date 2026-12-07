import { z } from "zod";
import { idField, idCursorQuery } from "./common.js";

const questionIdParam = z.object({ questionId: idField("question ID") });
const answerIdParam = z.object({ answerId: idField("answer ID") });

// min 5 matches the Answer model; max is 10000 for public answers, 2000 for private ones
export const answerTextField = (max = 10000) =>
  z
    .string({ error: "Answer text is required" })
    .trim()
    .min(1, "Answer text is required")
    .min(5, "Answer must be at least 5 characters")
    .max(max, `Answer cannot exceed ${max} characters`);

// GET /answers/my?cursor=&limit=
export const getMyAnswersSchema = { query: idCursorQuery };

// GET /answers/question/:questionId/count
export const answerCountSchema = { params: questionIdParam };

// GET /answers/question/:questionId?cursor=&limit=
export const getAnswersByQuestionSchema = {
  params: questionIdParam,
  query: idCursorQuery,
};

// GET /answers/:answerId, DELETE /answers/:answerId, PATCH /answers/:answerId/best
export const answerIdSchema = { params: answerIdParam };

// POST /answers/question/:questionId
export const createAnswerSchema = {
  params: questionIdParam,
  body: z.object({ text: answerTextField(10000) }).strict(),
};

// PUT /answers/:answerId
export const updateAnswerSchema = {
  params: answerIdParam,
  body: z.object({ text: answerTextField(10000) }).strict(),
};

// PATCH /answers/:answerId/vote
export const voteAnswerSchema = {
  params: answerIdParam,
  body: z
    .object({
      voteType: z.enum(["upvote", "downvote"], {
        error: "voteType must be 'upvote' or 'downvote'",
      }),
    })
    .strict(),
};
