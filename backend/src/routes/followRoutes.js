// routes/followRoutes.js
import express from "express";
import { protect, optionalAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  followUser,
  unfollowUser,
  getFollowers,
  getFollowing,
  getFollowersCount,
  getFollowingCount,
  checkIsFollowing,
} from "../controllers/followControl.js";
import {
  userIdSchema,
  followListSchema,
} from "../validations/follow.validation.js";

const router = express.Router();

// 🔹 Follow / Unfollow
router.post("/follow/:userId", protect, validate(userIdSchema), followUser);
router.delete(
  "/unfollow/:userId",
  protect,
  validate(userIdSchema),
  unfollowUser,
);

// 🔹 Get followers / following (public, তবে logged-in হলে block filter চলবে)
router.get(
  "/followers/:userId",
  optionalAuth,
  validate(followListSchema),
  getFollowers,
);
router.get(
  "/following/:userId",
  optionalAuth,
  validate(followListSchema),
  getFollowing,
);

// 🔹 Get followers / following count
router.get(
  "/followers/count/:userId",
  validate(userIdSchema),
  getFollowersCount,
); // public
router.get(
  "/following/count/:userId",
  validate(userIdSchema),
  getFollowingCount,
); // public

router.get(
  "/is-following/:userId",
  protect,
  validate(userIdSchema),
  checkIsFollowing,
);

export default router;
