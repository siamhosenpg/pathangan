import Post from "../../models/postmodel.js";
import Reaction from "../../models/reactionModel.js";
import Follow from "../../models/followModel.js";
import { attachAnswerPreviews } from "../../helpers/attachAnswerPreviews.js";
import { getBlockedUserIds } from "../../helpers/blockHelper.js"; // তোমার আসল path অনুযায়ী বদলাও
import {
  attachModerationNotice,
  buildModerationNotice,
} from "../../helpers/moderation/moderationNotice.js";

// সবার কাছ থেকে লুকানো থাকবে (list/feed-এর জন্য)
const HIDDEN_STATUSES = ["deleted", "removed", "auto_hidden", "hidden"];

// মালিক নিজের profile-এ auto_hidden / hidden দেখতে পারবে, এই দুটো ছাড়া
const OWNER_HIDDEN_STATUSES = ["deleted", "removed"];

// list-এর প্রতিটা question: মালিক হলে moderation বার্তা বসে,
// moderationHistory ও reportCount (ভেতরের তথ্য) কারো response-এ যায় না
const prepareQuestion = (q, isOwner) => {
  const clean = { ...attachModerationNotice(q, isOwner) };
  delete clean.reportCount;
  return clean;
};

// ===================== GET ALL QUESTION POSTS (cursor-based, N+1 fixed) =====================
export const getAllQuestions = async (req, res) => {
  try {
    // limit 1–50 (ডিফল্ট 10), cursor = সঠিক Date (না-ও থাকতে পারে)
    const { limit, cursor } = req.validatedData.query;
    const userId = req.user?.id || null;

    // ── Block: দুই দিকের blocked user ID ──────────────────
    const blockedIds = await getBlockedUserIds(userId);

    // public feed-এ শুধু public question (private আগে এখানে এসে যেত)
    const query = {
      postType: "question",
      privacy: "public",
      moderationStatus: { $nin: HIDDEN_STATUSES },
    };
    if (cursor) query.createdAt = { $lt: cursor };
    if (blockedIds.length > 0) query.userid = { $nin: blockedIds };

    const questions = await Post.find(query)
      .populate("userid", "name username badges profileImage gender")
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = questions.length > limit;
    if (hasMore) questions.pop();

    // ── Reaction merge ────────────────────────────────────
    let reactedSet = new Set();

    if (userId && questions.length > 0) {
      const postIds = questions.map((q) => q._id);

      const reactions = await Reaction.find({
        userId,
        postId: { $in: postIds },
      })
        .select("postId")
        .lean();

      reactedSet = new Set(reactions.map((r) => r.postId.toString()));
    }

    // ── Follow status merge (N+1 fix) ──────────────────────
    let followingSet = new Set();

    if (userId && questions.length > 0) {
      const authorIds = new Set();

      questions.forEach((q) => {
        if (q.userid?._id) authorIds.add(q.userid._id.toString());
      });

      authorIds.delete(userId.toString());

      if (authorIds.size > 0) {
        const followings = await Follow.find({
          followerId: userId,
          followingId: { $in: Array.from(authorIds) },
        })
          .select("followingId")
          .lean();

        followingSet = new Set(followings.map((f) => f.followingId.toString()));
      }
    }

    // ── Final merge: isReacted + userid.isFollowing ────────
    let finalQuestions = questions.map((q) => {
      const isOwner =
        !!userId && q.userid?._id?.toString() === userId.toString();

      const merged = {
        ...prepareQuestion(q, isOwner),
        isReacted: reactedSet.has(q._id.toString()),
      };

      if (merged.userid) {
        merged.userid = {
          ...merged.userid,
          isFollowing: followingSet.has(merged.userid._id.toString()),
        };
      }

      return merged;
    });

    // ── Answer preview merge (blocked user-এর answer বাদ) ──
    finalQuestions = await attachAnswerPreviews(finalQuestions, blockedIds);

    res.json({
      questions: finalQuestions,
      nextCursor: hasMore
        ? finalQuestions[finalQuestions.length - 1].createdAt
        : null,
    });
  } catch (err) {
    console.error("getAllQuestions error:", err);
    res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET QUESTION POSTS BY USERID =====================
export const getQuestionsByUserId = async (req, res) => {
  try {
    const { userid } = req.validatedData.params;
    const { limit, cursor } = req.validatedData.query;
    const currentUserId = req.user?.id || null;

    // নিজের profile দেখছে কিনা
    const isOwner =
      !!currentUserId && currentUserId.toString() === userid.toString();

    // ── Hidden: block সম্পর্ক বা ডিলিট হওয়া ইউজার হলে খালি লিস্ট ──
    const blockedIds = await getBlockedUserIds(currentUserId);

    if (blockedIds.some((id) => id.toString() === userid.toString())) {
      return res.status(200).json({
        questions: [],
        count: 0,
        nextCursor: null,
      });
    }

    // মালিক নিজের profile-এ private ও auto_hidden দেখবে।
    // অন্যরা শুধু public ও দেখা যায় এমন question দেখবে
    const query = isOwner
      ? {
          userid,
          postType: "question",
          moderationStatus: { $nin: OWNER_HIDDEN_STATUSES },
        }
      : {
          userid,
          postType: "question",
          privacy: "public",
          moderationStatus: { $nin: HIDDEN_STATUSES },
        };
    if (cursor) query.createdAt = { $lt: cursor };

    const questions = await Post.find(query)
      .populate("userid", "name username badges profileImage gender")
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = questions.length > limit;
    if (hasMore) questions.pop();

    // ── Reaction merge ────────────────────────────────────
    let reactedSet = new Set();

    if (currentUserId && questions.length > 0) {
      const postIds = questions.map((q) => q._id);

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

    if (currentUserId && questions.length > 0) {
      const authorIds = new Set();

      questions.forEach((q) => {
        if (q.userid?._id) authorIds.add(q.userid._id.toString());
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

    // ── Final merge ──────────────────────────────────────
    let finalQuestions = questions.map((q) => {
      const merged = {
        ...prepareQuestion(q, isOwner),
        isReacted: reactedSet.has(q._id.toString()),
      };

      if (merged.userid) {
        merged.userid = {
          ...merged.userid,
          isFollowing: followingSet.has(merged.userid._id.toString()),
        };
      }

      return merged;
    });

    // ── Answer preview merge ───────────────────────────────
    finalQuestions = await attachAnswerPreviews(finalQuestions, blockedIds);

    return res.status(200).json({
      questions: finalQuestions,
      count: finalQuestions.length,
      nextCursor: hasMore
        ? finalQuestions[finalQuestions.length - 1].createdAt
        : null,
    });
  } catch (err) {
    console.error("getQuestionsByUserId error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET SINGLE QUESTION BY ID =====================
export const getQuestionById = async (req, res) => {
  try {
    const { id } = req.validatedData.params;

    const question = await Post.findOne({ _id: id, postType: "question" })
      .populate("userid", "name username badges bio profileImage gender")
      .lean();

    if (!question)
      return res.status(404).json({ message: "Question not found" });

    const userId = req.user?.id || null;
    const isAdmin = req.user?.role === "admin";

    const authorId = question.userid?._id?.toString();
    const isOwner = !!userId && authorId === userId.toString();

    // ── Hidden check: block সম্পর্ক বা ডিলিট হওয়া author হলে 404 ──
    const blockedIds = await getBlockedUserIds(userId);

    if (authorId && blockedIds.some((b) => b.toString() === authorId)) {
      return res.status(404).json({ message: "Question not found" });
    }

    // ── Soft-deleted check ─────────────────────────────────
    if (OWNER_HIDDEN_STATUSES.includes(question.moderationStatus)) {
      return res.status(200).json({
        isDeleted: true,
        moderationStatus: question.moderationStatus,
        message: "This post has been deleted",
        _id: question._id,
      });
    }

    // ── auto_hidden / hidden / private: শুধু মালিক বা admin দেখতে পারবে, অন্যরা 404 ──
    const restricted =
      ["auto_hidden", "hidden"].includes(question.moderationStatus) ||
      question.privacy !== "public";

    if (restricted && !isOwner && !isAdmin) {
      return res.status(404).json({ message: "Question not found" });
    }

    // ── Reaction check ────────────────────────────────────
    let isReacted = false;

    if (userId) {
      const reaction = await Reaction.findOne({
        userId,
        postId: question._id,
      }).lean();

      isReacted = !!reaction;
    }

    // ── Follow status ──────────────────────────────────────
    let isFollowing = false;

    if (userId && question.userid?._id) {
      const followedId = question.userid._id.toString();

      if (followedId !== userId.toString()) {
        const followRecord = await Follow.findOne({
          followerId: userId,
          followingId: followedId,
        }).lean();

        isFollowing = !!followRecord;
      }
    }

    // ── মালিক হলে moderation বার্তা ──
    const moderationNotice = isOwner ? buildModerationNotice(question) : null;

    // moderationHistory ও reportCount শুধু admin দেখতে পারবে
    if (!isAdmin) {
      delete question.moderationHistory;
      delete question.reportCount;
    }

    // ── Merge isReacted + isFollowing + moderationNotice ──
    let finalQuestion = {
      ...question,
      isReacted,
      moderationNotice,
      userid: question.userid
        ? { ...question.userid, isFollowing }
        : question.userid,
    };

    // ── Answer preview merge (blocked/ডিলিট user-এর answer বাদ) ──
    const [withPreview] = await attachAnswerPreviews(
      [finalQuestion],
      blockedIds,
    );
    finalQuestion = withPreview;

    res.json(finalQuestion);
  } catch (err) {
    console.error("getQuestionById error:", err);
    res.status(500).json({ message: "Server error" });
  }
};
