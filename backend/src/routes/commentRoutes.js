import express from "express";
import {
  getCommentsCount,
  createComment,
  getCommentsByPost,
  updateComment,
  deleteComment,
  getRepliesByComment,
} from "../controllers/commentController.js";
import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  getCommentsCountSchema,
  getCommentsByPostSchema,
  getRepliesSchema,
  createCommentSchema,
  updateCommentSchema,
  deleteCommentSchema,
} from "../validations/comment.validation.js";

const router = express.Router();

// count
router.get(
  "/count/:postId",
  optionalAuth,
  validate(getCommentsCountSchema),
  getCommentsCount,
);

// replies — /:postId এর আগে থাকতে হবে
router.get(
  "/replies/:commentId",
  optionalAuth,
  validate(getRepliesSchema),
  getRepliesByComment,
);

// get comments of a post
router.get(
  "/:postId",
  optionalAuth,
  validate(getCommentsByPostSchema),
  getCommentsByPost,
);

// create
router.post("/", protect, validate(createCommentSchema), createComment);

// update
router.put(
  "/:commentId",
  protect,
  validate(updateCommentSchema),
  updateComment,
);

// delete
router.delete(
  "/:commentId",
  protect,
  validate(deleteCommentSchema),
  deleteComment,
);

export default router;
