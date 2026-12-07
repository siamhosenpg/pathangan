import Block from "../models/blockModel.js";
import User from "../models/usermodel.js";
import Follow from "../models/followModel.js";
import { USER_SELECT, maskUser } from "../helpers/userMask.js";

// দুই user-এর মধ্যের follow সম্পর্ক (দুই দিকেরই) মুছে counter ঠিক করা
const removeFollowsBetween = async (userA, userB) => {
  const follows = await Follow.find({
    $or: [
      { followerId: userA, followingId: userB },
      { followerId: userB, followingId: userA },
    ],
  })
    .select("_id")
    .lean();

  if (follows.length === 0) return;

  // একটা একটা করে মুছি, আর শুধু যেগুলো সত্যিই এই মুহূর্তে মুছেছে তাদের counter কমাই।
  // (এর মধ্যে অন্য request unfollow করে ফেললে counter দুইবার কমত)
  const deleted = await Promise.all(
    follows.map((f) => Follow.findOneAndDelete({ _id: f._id }).lean()),
  );
  const removed = deleted.filter(Boolean);

  if (removed.length === 0) return;

  // counter কখনো 0-এর নিচে নামবে না
  await User.bulkWrite(
    removed.flatMap((f) => [
      {
        updateOne: {
          filter: {
            _id: f.followingId,
            "activityStats.totalFollowers": { $gt: 0 },
          },
          update: { $inc: { "activityStats.totalFollowers": -1 } },
        },
      },
      {
        updateOne: {
          filter: {
            _id: f.followerId,
            "activityStats.totalFollowing": { $gt: 0 },
          },
          update: { $inc: { "activityStats.totalFollowing": -1 } },
        },
      },
    ]),
  );
};

// ===================== BLOCK USER =====================
export const blockUser = async (req, res) => {
  try {
    const myId = req.user?.id?.toString();
    // userId আগেই যাচাই হয়েছে এবং ছোট হাতের ObjectId হয়ে এসেছে
    const { userId } = req.validatedData.params;

    if (!myId) return res.status(401).json({ message: "Login required" });

    if (myId === userId) {
      return res.status(400).json({ message: "You cannot block yourself" });
    }

    const target = await User.findOne({
      _id: userId,
      accountStatus: { $nin: ["deleted"] },
    }).select("_id");

    if (!target) return res.status(404).json({ message: "User not found" });

    // আগে block record তৈরি (আগে থেকে থাকলে duplicate error ignore)
    try {
      await Block.create({ blocker: myId, blocked: userId });
    } catch (err) {
      if (err.code !== 11000) throw err;
    }

    // দুই দিকের follow সম্পর্ক মুছে counter ঠিক করা
    await removeFollowsBetween(myId, userId);

    return res.status(200).json({ success: true, message: "User blocked" });
  } catch (err) {
    console.error("blockUser error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== UNBLOCK USER =====================
export const unblockUser = async (req, res) => {
  try {
    const myId = req.user?.id;
    const { userId } = req.validatedData.params;

    if (!myId) return res.status(401).json({ message: "Login required" });

    await Block.deleteOne({ blocker: myId, blocked: userId });

    return res.status(200).json({ success: true, message: "User unblocked" });
  } catch (err) {
    console.error("unblockUser error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== MY BLOCKED LIST (cursor) =====================
export const getBlockedUsers = async (req, res) => {
  try {
    const myId = req.user?.id;
    if (!myId) return res.status(401).json({ message: "Login required" });

    // limit 1–50 (ডিফল্ট 20), cursor = সঠিক ObjectId (না-ও থাকতে পারে)
    const { limit, cursor } = req.validatedData.query;

    const query = { blocker: myId };
    if (cursor) query._id = { $lt: cursor };

    const blocks = await Block.find(query)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .populate("blocked", `${USER_SELECT} greenmarkVerified`)
      .lean();

    const hasMore = blocks.length > limit;
    if (hasMore) blocks.pop();

    // ডিলিট / ব্যান / ডিঅ্যাকটিভ user-এর তথ্য client-এ যাবে না (maskUser → null → বাদ)
    const users = blocks
      .map((b) => ({
        blockId: b._id,
        user: maskUser(b.blocked),
        blockedAt: b.createdAt,
      }))
      .filter((item) => item.user);

    return res.status(200).json({
      success: true,
      users,
      hasMore,
      nextCursor: hasMore ? blocks[blocks.length - 1]._id : null,
    });
  } catch (err) {
    console.error("getBlockedUsers error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== BLOCK STATUS (শুধু আমি block করেছি কিনা) =====================
export const getBlockStatus = async (req, res) => {
  try {
    const myId = req.user?.id;
    const { userId } = req.validatedData.params;

    if (!myId) return res.status(401).json({ message: "Login required" });

    const exists = await Block.exists({ blocker: myId, blocked: userId });

    // কেউ আমাকে block করেছে কিনা সেটা কখনো জানানো হয় না
    return res.status(200).json({ success: true, isBlockedByMe: !!exists });
  } catch (err) {
    console.error("getBlockStatus error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};
