import { z } from "zod";
import { idField, dateCursorQuery } from "./common.js";

// GET /questions?cursor=&limit=
export const getAllQuestionsSchema = { query: dateCursorQuery };

// GET /questions/user/:userid?cursor=&limit=   (userid = MongoDB _id)
export const getQuestionsByUserIdSchema = {
  params: z.object({ userid: idField("user ID") }),
  query: dateCursorQuery,
};

// GET /questions/:id
export const getQuestionByIdSchema = {
  params: z.object({ id: idField("post ID") }),
};
