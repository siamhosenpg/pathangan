import express from "express";
import upload from "../middleware/upload.js";
import { optionalProtect } from "../middleware/optionalProtect.js";
import {
  createPost,
  createQuestionPost,
  createCoursePost,
  updatePost,
  deletePost,
  getPostById,
  getPostCountByUserId,
} from "../controllers/postcontrol.js";
import { getPosts } from "../controllers/post/feedController.js";
import { getPostsByUserId } from "../controllers/post/userPostsController.js";
import { recordView } from "../controllers/post/viewController.js";
import { protect } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  getPostsSchema,
  postIdSchema,
  userPostCountSchema,
  getPostsByUserIdSchema,
  createPostSchema,
  createQuestionSchema,
  createCourseSchema,
  updatePostSchema,
} from "../validations/post.validation.js";

const router = express.Router();

// ✅ Static routes আগে
router.get("/", optionalProtect, validate(getPostsSchema), getPosts);
router.get(
  "/user/:userid/count",
  optionalProtect,
  validate(userPostCountSchema),
  getPostCountByUserId,
);
router.get(
  "/user/:userid",
  optionalProtect,
  validate(getPostsByUserIdSchema),
  getPostsByUserId,
);
router.get("/post/:id", optionalProtect, validate(postIdSchema), getPostById);

// ✅ Create routes
// ক্রম: protect → multer (body/ফাইল parse) → validate → controller
router.post(
  "/",
  protect,
  upload.array("media", 10),
  validate(createPostSchema),
  createPost,
);
router.post(
  "/create/question",
  protect,
  validate(createQuestionSchema),
  createQuestionPost,
);
router.post(
  "/create/course",
  protect,
  upload.array("media", 10),
  validate(createCourseSchema),
  createCoursePost,
);

// ✅ Dynamic :id routes সবার শেষে
router.put("/:id", protect, validate(updatePostSchema), updatePost);
router.delete("/:id", protect, validate(postIdSchema), deletePost);

router.post("/view/:postId", optionalProtect, recordView);

export default router;
