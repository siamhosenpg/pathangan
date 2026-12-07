import mongoose from "mongoose";
import User from "../../models/usermodel.js";
import { getBlockedUserIds } from "../../helpers/blockHelper.js";
import { PUBLIC_USER_PROJECTION } from "../../helpers/serializer/userSerializer.js";

export const getPeople = async (req, res) => {
  try {
    const loggedUserId = req.user?.id;

    if (!loggedUserId) {
      return res.status(401).json({ message: "Login required" });
    }

    // getPeopleSchema আগেই যাচাই করেছে: cursor = সঠিক ObjectId (না থাকতেও পারে), limit 1–50 (ডিফল্ট 10)
    const { cursor, limit } = req.validatedData.query;

    const loggedUserObjectId = new mongoose.Types.ObjectId(loggedUserId);

    // block করা / আমাকে block করা user suggestion থেকে বাদ
    const blockedIds = await getBlockedUserIds(loggedUserId);
    const blockedObjectIds = blockedIds.map(
      (id) => new mongoose.Types.ObjectId(id.toString()),
    );

    const matchStage = {
      _id: {
        $ne: loggedUserObjectId,
        ...(blockedObjectIds.length > 0 && { $nin: blockedObjectIds }),
        ...(cursor && { $gt: new mongoose.Types.ObjectId(cursor) }),
      },
      // deleted, banned, deactivated, suspended account people list এ আসবে না
      accountStatus: {
        $nin: ["deleted", "banned", "deactivated", "suspended"],
      },
    };

    const suggestions = await User.aggregate([
      { $match: matchStage },
      { $sort: { _id: 1 } },
      {
        $lookup: {
          from: "follows",
          let: { targetUserId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ["$followerId", loggedUserObjectId] },
                    { $eq: ["$followingId", "$$targetUserId"] },
                  ],
                },
              },
            },
          ],
          as: "followInfo",
        },
      },
      {
        $addFields: {
          isFollowing: { $gt: [{ $size: "$followInfo" }, 0] },
        },
      },
      // আগে থেকে follow করা account suggestion এ আসবে না
      { $match: { isFollowing: false } },
      // শুধু public field (আগে শুধু password বাদ যেত, বাকি সব বেরিয়ে যেত)
      { $project: { ...PUBLIC_USER_PROJECTION, isFollowing: 1 } },
      { $limit: limit + 1 },
    ]);

    const hasMore = suggestions.length > limit;
    const users = hasMore ? suggestions.slice(0, limit) : suggestions;
    const nextCursor = users.length > 0 ? users[users.length - 1]._id : null;

    res.status(200).json({
      count: users.length,
      users,
      nextCursor: hasMore ? nextCursor : null,
      hasMore,
    });
  } catch (err) {
    res.status(500).json({
      message: "Server error while loading suggestions",
      error: err.message,
    });
  }
};
