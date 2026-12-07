import { z } from "zod";
import { idField, blankToUndefined, dateCursorQuery } from "./common.js";

const QUESTION_MAX = 1000; // PrivateQuestion model-এর maxlength-এর সাথে মিল

const questionText = z
  .string({ error: "questionText is required" })
  .trim()
  .min(1, "questionText is required")
  .max(QUESTION_MAX, `Question cannot exceed ${QUESTION_MAX} characters`);

const modeField = blankToUndefined(
  z
    .enum(["inbox", "sent"], { error: "mode must be 'inbox' or 'sent'" })
    .default("inbox"),
);

const questionIdParam = z.object({ id: idField("question ID") });

// POST /private-questions
export const sendPrivateQuestionSchema = {
  body: z.object({ receiverId: idField("receiverId"), questionText }).strict(),
};

// GET /private-questions/inbox?status=&cursor=&limit=
export const getInboxSchema = {
  query: dateCursorQuery.extend({
    status: blankToUndefined(
      z
        .enum(["pending", "answered", "ignored"], {
          error: "Invalid status value",
        })
        .optional(),
    ),
  }),
};

// GET /private-questions/sent
export const getSentQuestionsSchema = { query: dateCursorQuery };

// GET /private-questions/people?mode=&cursor=&limit=
export const getPrivateQuestionPeopleSchema = {
  query: dateCursorQuery.extend({ mode: modeField }),
};

// GET /private-questions/with/:userId?mode=&cursor=&limit=
export const getQuestionsWithUserSchema = {
  params: z.object({ userId: idField("user ID") }),
  query: dateCursorQuery.extend({ mode: modeField }),
};

// GET /private-questions/:id  and  DELETE /private-questions/:id
export const privateQuestionIdSchema = { params: questionIdParam };

// PATCH /private-questions/:id
export const editPrivateQuestionSchema = {
  params: questionIdParam,
  body: z.object({ questionText }).strict(),
};

// PATCH /private-questions/:id/status  ("answered" can never be set by hand)
export const updateQuestionStatusSchema = {
  params: questionIdParam,
  body: z
    .object({
      status: z.enum(["ignored", "pending"], { error: "Invalid status value" }),
    })
    .strict(),
};
