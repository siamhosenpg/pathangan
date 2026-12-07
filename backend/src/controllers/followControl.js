import Follow from "../models/followModel.js";
import User from "../models/usermodel.js";
import { createNotification } from "../controllers/notification/notificationcontroller.js";
import { Notification } from "../models/notification/notificationmodel.js";
import { getBlockedUserIds, getBlockRelation } from "../helpers/blockHelper.js"; // path মিলিয়ে নাও

// এই অবস্থার account-কে follow করা যাবে না, আর তাদের count দেখানো হবে না
const INACTIVE_ACCOUNT_STATUSES = ["deleted", "banned", "deactivated"];

// 🔹 Follow a user
export const followUser = async (req, res) => {
  try {
    // userId আগেই যাচাই হয়েছে এবং ছোট হাতের ObjectId হয়ে এসেছে
    const { userId } = req.validatedData.params;
    const followerId = req.user.id.toString();

    if (userId === followerId) {
      return res.status(400).json({ message: "You cannot follow yourself" });
    }

    // ── যে user আসলে নেই বা ডিলিট/ব্যান/ডিঅ্যাকটিভ, তাকে follow করা যাবে না ──
    const target = await User.exists({
      _id: userId,
      accountStatus: { $nin: INACTIVE_ACCOUNT_STATUSES },
    });
    if (!target) {
      return res.status(404).json({ message: "User not found" });
    }

    // ── Block check: দুই দিকের যেকোনো block থাকলে follow করা যাবে না ──
    const relation = await getBlockRelation(followerId, userId);
    if (relation.any) {
      return res.status(404).json({ message: "User not found" });
    }

    const existing = await Follow.findOne({ followerId, followingId: userId });
    if (existing) {
      return res.status(400).json({ message: "Already following this user" });
    }

    let follow;
    try {
      follow = await Follow.create({ followerId, followingId: userId });
    } catch (err) {
      // একসাথে দুটো request এলে unique index দ্বিতীয়টা ঠেকায়
      if (err.code === 11000) {
        return res.status(400).json({ message: "Already following this user" });
      }
      throw err;
    }

    await Promise.all([
      User.findByIdAndUpdate(userId, {
        $inc: { "activityStats.totalFollowers": 1 },
      }),
      User.findByIdAndUpdate(followerId, {
        $inc: { "activityStats.totalFollowing": 1 },
      }),
    ]);

    try {
      await createNotification({
        userId,
        type: "follow",
        actorId: followerId,
      });
    } catch (err) {
      console.error("Follow notification error:", err);
    }

    return res.status(201).json({
      success: true,
      message: "User followed successfully",
      follow,
    });
  } catch (err) {
    console.error("Follow error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Unfollow a user
export const unfollowUser = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;
    const followerId = req.user.id.toString();

    const deleted = await Follow.findOneAndDelete({
      followerId,
      followingId: userId,
    });

    if (!deleted) {
      return res
        .status(400)
        .json({ message: "You are not following this user" });
    }

    // counter কখনো 0-এর নিচে নামবে না
    await Promise.all([
      User.updateOne(
        { _id: userId, "activityStats.totalFollowers": { $gt: 0 } },
        { $inc: { "activityStats.totalFollowers": -1 } },
      ),
      User.updateOne(
        { _id: followerId, "activityStats.totalFollowing": { $gt: 0 } },
        { $inc: { "activityStats.totalFollowing": -1 } },
      ),
    ]);

    // ✅ Unfollow korle follow notification remove koro
    try {
      await Notification.deleteOne({
        userId,
        actorId: followerId,
        type: "follow",
      });
    } catch (err) {
      console.error("Unfollow notification delete error:", err);
    }

    return res
      .status(200)
      .json({ success: true, message: "User unfollowed successfully" });
  } catch (err) {
    console.error("Unfollow error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Get followers of a user (infinite scroll)
// GET /followers/:userId?limit=20&cursor=<lastId>
export const getFollowers = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;
    // limit 1–50 (ডিফল্ট 20), cursor = সঠিক ObjectId (না-ও থাকতে পারে)
    const { limit, cursor } = req.validatedData.query;

    const blockedIds = await getBlockedUserIds(req.user?.id);

    // প্রোফাইল ওনারের সাথে block সম্পর্ক থাকলে খালি লিস্ট
    if (blockedIds.some((b) => b.toString() === userId)) {
      return res.status(200).json({
        success: true,
        count: 0,
        followers: [],
        nextCursor: null,
        hasMore: false,
      });
    }

    const filter = { followingId: userId };
    if (cursor) filter._id = { $lt: cursor };
    // blocked user-রা লিস্টে আসবে না (query-তেই বাদ, তাই pagination ঠিক থাকে)
    if (blockedIds.length > 0) filter.followerId = { $nin: blockedIds };

    // limit + 1 anchi jate bujhte pari aro data ache kina
    const docs = await Follow.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .populate("followerId", "name username profileImage")
      .lean();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor =
      hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1]._id : null;

    // deleted user thakle populate null hobe, seta filter kore dilam
    const followers = pageDocs.filter((f) => f.followerId);

    return res.status(200).json({
      success: true,
      count: followers.length,
      followers,
      nextCursor,
      hasMore,
    });
  } catch (err) {
    console.error("Get followers error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Get following of a user (infinite scroll)
// GET /following/:userId?limit=20&cursor=<lastId>
export const getFollowing = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;
    const { limit, cursor } = req.validatedData.query;

    const blockedIds = await getBlockedUserIds(req.user?.id);

    if (blockedIds.some((b) => b.toString() === userId)) {
      return res.status(200).json({
        success: true,
        count: 0,
        following: [],
        nextCursor: null,
        hasMore: false,
      });
    }

    const filter = { followerId: userId };
    if (cursor) filter._id = { $lt: cursor };
    if (blockedIds.length > 0) filter.followingId = { $nin: blockedIds };

    const docs = await Follow.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .populate("followingId", "name username profileImage bio")
      .lean();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const nextCursor =
      hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1]._id : null;

    const following = pageDocs.filter((f) => f.followingId);

    return res.status(200).json({
      success: true,
      count: following.length,
      following,
      nextCursor,
      hasMore,
    });
  } catch (err) {
    console.error("Get following error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Get followers count
export const getFollowersCount = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;

    // ডিলিট/ব্যান/ডিঅ্যাকটিভ account-এর count দেখানো হবে না (0 ফেরত)
    const user = await User.findOne({
      _id: userId,
      accountStatus: { $nin: INACTIVE_ACCOUNT_STATUSES },
    })
      .select("activityStats.totalFollowers")
      .lean();

    return res.status(200).json({
      success: true,
      followersCount: user?.activityStats?.totalFollowers || 0,
    });
  } catch (err) {
    console.error("Followers count error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Get following count
export const getFollowingCount = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;

    const user = await User.findOne({
      _id: userId,
      accountStatus: { $nin: INACTIVE_ACCOUNT_STATUSES },
    })
      .select("activityStats.totalFollowing")
      .lean();

    return res.status(200).json({
      success: true,
      followingCount: user?.activityStats?.totalFollowing || 0,
    });
  } catch (err) {
    console.error("Following count error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// 🔹 Check if following
export const checkIsFollowing = async (req, res) => {
  try {
    const { userId } = req.validatedData.params;
    const followerId = req.user.id;

    const exists = await Follow.exists({ followerId, followingId: userId });
    return res.status(200).json({ success: true, isFollowing: !!exists });
  } catch (err) {
    console.error("Check following error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};
