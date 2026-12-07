import { z } from "zod";
import { objectId, blankToUndefined, pageQuery } from "./common.js";

// Comment model-এর maxlength: 1000 এর সাথে মিল রাখা
const commentText = z
  .string({ error: "text is required" })
  .trim()
  .min(1, "text is required")
  .max(1000, "Comment cannot exceed 1000 characters");

// GET /comments/count/:postId
export const getCommentsCountSchema = {
  params: z.object({ postId: objectId }),
};

// GET /comments/:postId?page=&limit=
export const getCommentsByPostSchema = {
  params: z.object({ postId: objectId }),
  query: pageQuery,
};

// GET /comments/replies/:commentId?page=&limit=
export const getRepliesSchema = {
  params: z.object({ commentId: objectId }),
  query: pageQuery,
};

// POST /comments
// parentCommentId না থাকলে (বা null / খালি string হলে) এটা root comment
export const createCommentSchema = {
  body: z
    .object({
      postId: objectId,
      text: commentText,
      parentCommentId: blankToUndefined(objectId.nullish()),
    })
    .strict(),
};

// PUT /comments/:commentId
export const updateCommentSchema = {
  params: z.object({ commentId: objectId }),
  body: z.object({ text: commentText }).strict(),
};

// DELETE /comments/:commentId
export const deleteCommentSchema = {
  params: z.object({ commentId: objectId }),
};
