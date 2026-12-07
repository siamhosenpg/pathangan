import Post from "../../models/postmodel.js";
import Reaction from "../../models/reactionModel.js";
import Follow from "../../models/followModel.js";
import { attachAnswerPreviews } from "../../helpers/attachAnswerPreviews.js";
import { attachModerationNotice } from "../../helpers/moderation/moderationNotice.js";

import {
  getBlockRelation,
  getBlockedUserIds,
  isUserDeleted,
} from "../../helpers/blockHelper.js";

export const getPostsByUserId = async (req, res) => {
  try {
    // validate middleware আগেই যাচাই করেছে:
    // userid = সঠিক ObjectId, limit = 1–50 (ডিফল্ট 10), cursor = সঠিক Date, postType = post/question/course
    const { userid: userId } = req.validatedData.params;
    const { limit, cursor, postType } = req.validatedData.query;

    // ── ডিলিট হওয়া ইউজারের পোস্ট কেউ দেখতে পারবে না (login না থাকলেও) ──
    if (await isUserDeleted(userId)) {
      return res.status(404).json({ message: "User not found" });
    }

    const currentUserId = req.user?.id || null;

    // নিজের profile দেখছে কিনা
    const isOwner =
      !!currentUserId && currentUserId.toString() === userId.toString();

    // ── Block check ──
    if (currentUserId && !isOwner) {
      const relation = await getBlockRelation(currentUserId, userId);

      // সে আমাকে block করেছে → যেন user-ই নেই
      if (relation.blockedMe) {
        return res.status(404).json({ message: "User not found" });
      }

      // আমি তাকে block করেছি → খালি list
      if (relation.blockedByMe) {
        return res.status(200).json({
          posts: [],
          count: 0,
          nextCursor: null,
          isBlockedByMe: true,
        });
      }
    }

    // মালিক নিজের profile-এ private ও auto_hidden দেখবে।
    // অন্যরা শুধু public ও দেখা যায় এমন post দেখবে (getPostCountByUserId-এর নিয়মের সাথে মিল)
    const query = isOwner
      ? {
          userid: userId,
          moderationStatus: { $nin: ["deleted", "removed"] },
        }
      : {
          userid: userId,
          privacy: "public",
          moderationStatus: {
            $nin: ["deleted", "removed", "auto_hidden", "hidden"],
          },
        };

    if (cursor) query.createdAt = { $lt: cursor };
    if (postType) query.postType = postType;

    const posts = await Post.find(query)
      .populate(
        "userid",
        "name username greenmarkVerified bio profileImage gender",
      )
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = posts.length > limit;
    if (hasMore) posts.pop();

    // ── Reaction merge ────────────────────────────────────
    let reactedSet = new Set();

    if (currentUserId && posts.length > 0) {
      const postIds = posts.map((p) => p._id);
      const reactions = await Reaction.find({
        userId: currentUserId,
        postId: { $in: postIds },
      })
        .select("postId")
        .lean();
      reactedSet = new Set(reactions.map((r) => r.postId.toString()));
    }

    // ── Follow status merge (N+1 fix) ──────────────────────
    let followingSet = new Set();

    if (currentUserId && posts.length > 0) {
      const authorIds = new Set();
      posts.forEach((post) => {
        if (post.userid?._id) authorIds.add(post.userid._id.toString());
      });
      authorIds.delete(currentUserId.toString());

      if (authorIds.size > 0) {
        const followings = await Follow.find({
          followerId: currentUserId,
          followingId: { $in: Array.from(authorIds) },
        })
          .select("followingId")
          .lean();
        followingSet = new Set(followings.map((f) => f.followingId.toString()));
      }
    }

    // ── Final merge ────────────────────────────────────────
    // attachModerationNotice: মালিক হলে auto_hidden post-এ বার্তা বসায়,
    // আর সবার response থেকে moderationHistory সরিয়ে দেয়
    let finalPosts = posts.map((post) => {
      const merged = {
        ...attachModerationNotice(post, isOwner),
        isReacted: reactedSet.has(post._id.toString()),
      };
      if (merged.userid) {
        merged.userid = {
          ...merged.userid,
          isFollowing: followingSet.has(merged.userid._id.toString()),
        };
      }
      return merged;
    });

    const blockedIds = await getBlockedUserIds(currentUserId);
    finalPosts = await attachAnswerPreviews(finalPosts, blockedIds);

    return res.status(200).json({
      posts: finalPosts,
      count: finalPosts.length,
      nextCursor: hasMore ? finalPosts[finalPosts.length - 1].createdAt : null,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "Server error" });
  }
};
