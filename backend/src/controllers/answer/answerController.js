import mongoose from "mongoose";
import Answer from "../../models/answer/answerModel.js";
import Post from "../../models/postmodel.js";
import {
  getBlockedUserIds,
  getBlockRelation,
} from "../../helpers/blockHelper.js";
import { checkBadText } from "../../helpers/moderation/badTextFilter.js";
import { flagEntry } from "../../helpers/moderation/postModeration.js";
import {
  applyEditModeration,
  moderateAnswerInBackground,
  visibleAnswerFilter,
  withAnswerNotice,
} from "../../helpers/moderation/answerModeration.js";

const POPULATE_USER = "name username profileImage badges";

// এই অবস্থায় থাকা question-এ নতুন answer দেওয়া যাবে না
const BLOCKED_QUESTION_STATUSES = [
  "deleted",
  "removed",
  "auto_hidden",
  "hidden",
];

// hidden / private question (এবং তার answer) শুধু question-এর মালিক ও admin দেখবে
const RESTRICTED_QUESTION_STATUSES = ["auto_hidden", "hidden"];

const isRestrictedQuestion = (q) =>
  RESTRICTED_QUESTION_STATUSES.includes(q.moderationStatus) ||
  q.privacy !== "public";

const isOwnerOf = (question, viewerId) =>
  !!viewerId && question.userid.toString() === viewerId.toString();

// Answer model private question-এর উত্তরেও ব্যবহার হয়। তাই এই (public) route গুলো
// শুধু Post collection-এর question-এর answer ছুঁতে পারবে। না মিললে null
const findPublicQuestion = (questionId) =>
  Post.findOne({ _id: questionId, postType: "question" })
    .select("userid moderationStatus privacy")
    .lean();

// question দেখা যাবে কিনা (deleted/removed বা অন্যের hidden/private হলে false)
const canViewQuestion = (question, viewerId, isAdmin = false) => {
  if (!question) return false;
  if (["deleted", "removed"].includes(question.moderationStatus)) return false;
  if (!isRestrictedQuestion(question)) return true;
  return isAdmin || isOwnerOf(question, viewerId);
};

// ===================== CREATE ANSWER =====================
export const createAnswer = async (req, res) => {
  try {
    const { questionId } = req.validatedData.params;
    const { text } = req.validatedData.body; // trim ও দৈর্ঘ্য (5–10000) যাচাই হয়েছে
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const questionPost = await findPublicQuestion(questionId);

    if (
      !canViewQuestion(questionPost, userId) ||
      BLOCKED_QUESTION_STATUSES.includes(questionPost.moderationStatus)
    ) {
      return res.status(404).json({
        message: "Question not found or this post is not a question",
      });
    }

    // ── Block check: প্রশ্নকারীর সাথে block থাকলে উত্তর দেওয়া যাবে না ──
    const relation = await getBlockRelation(userId, questionPost.userid);
    if (relation.any) {
      return res.status(404).json({
        message: "Question not found or this post is not a question",
      });
    }

    // active (delete হয়নি) answer থাকলে নতুন দেওয়া যাবে না
    const existing = await Answer.findOne({
      questionId,
      userId,
      isDeleted: false,
    });
    if (existing) {
      return res
        .status(409)
        .json({ message: "You have already answered this question" });
    }

    // ── ধাপ ১: Local filter (API call ছাড়া, তাৎক্ষণিক) ──
    const local = checkBadText(text);

    // আগে delete করা answer থাকলে সেটাকেই নতুন করে চালু করা হবে
    const deletedAnswer = await Answer.findOne({
      questionId,
      userId,
      isDeleted: true,
    }).sort({ updatedAt: -1 });

    let answer;

    if (deletedAnswer) {
      deletedAnswer.text = text;
      deletedAnswer.isDeleted = false;
      deletedAnswer.isBestAnswer = false;
      deletedAnswer.upvotes = [];
      deletedAnswer.downvotes = [];
      deletedAnswer.upvotesCount = 0;
      deletedAnswer.downvotesCount = 0;

      // নতুন text, তাই moderation নতুন করে শুরু
      deletedAnswer.moderationStatus = local.flagged ? "auto_hidden" : "active";
      if (local.flagged) {
        deletedAnswer.moderationHistory.push(
          flagEntry("local_filter", local.flagType),
        );
      }

      await deletedAnswer.save();
      answer = deletedAnswer;
    } else {
      const answerData = { questionId, userId, text };

      // Local filter কিছু পেলে সরাসরি auto_hidden, Gemini call হবে না
      if (local.flagged) {
        answerData.moderationStatus = "auto_hidden";
        answerData.moderationHistory = [
          flagEntry("local_filter", local.flagType),
        ];
      }

      answer = await Answer.create(answerData);
    }

    await answer.populate("userId", POPULATE_USER);

    // ── ধাপ ২: save-এর পরে background-এ Gemini দিয়ে যাচাই ──
    if (!local.flagged) {
      moderateAnswerInBackground(answer._id, text);
    }

    return res.status(201).json({
      success: true,
      message: "Answer posted successfully",
      answer: withAnswerNotice(answer, true),
      moderation: {
        flagged: local.flagged,
        flagType: local.flagType,
        message: local.message,
      },
    });
  } catch (err) {
    if (err.code === 11000) {
      return res
        .status(409)
        .json({ message: "You have already answered this question" });
    }
    console.error("createAnswer error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET ALL ANSWERS FOR A QUESTION =====================
export const getAnswersByQuestion = async (req, res) => {
  try {
    const { questionId } = req.validatedData.params;
    // limit 1–50 (ডিফল্ট 10), cursor = সঠিক ObjectId (না-ও থাকতে পারে)
    const { limit, cursor } = req.validatedData.query;

    const viewerId = req.user?.id || null;
    const isAdmin = req.user?.role === "admin";

    // ── Block: viewer-এর সাথে দুই দিকের blocked user ──
    const blockedIds = await getBlockedUserIds(viewerId);

    // private question-এর উত্তর এই route দিয়ে পাওয়া যাবে না (সেগুলোর জন্য /private-answers)
    const questionPost = await findPublicQuestion(questionId);
    if (!questionPost) {
      return res.status(404).json({ message: "Question not found" });
    }

    // প্রশ্নকারী blocked হলে পুরো question লুকানো
    if (
      blockedIds.some((b) => b.toString() === questionPost.userid.toString())
    ) {
      return res.status(404).json({ message: "Question not found" });
    }

    // hidden / private question শুধু মালিক বা admin দেখবে
    if (
      isRestrictedQuestion(questionPost) &&
      !isOwnerOf(questionPost, viewerId) &&
      !isAdmin
    ) {
      return res.status(404).json({ message: "Question not found" });
    }

    const blockFilter =
      blockedIds.length > 0 ? { userId: { $nin: blockedIds } } : {};

    // auto_hidden answer শুধু যে লিখেছে সে দেখবে
    const visibleFilter = visibleAnswerFilter(viewerId);

    const matchQuery = {
      questionId: new mongoose.Types.ObjectId(questionId),
      isDeleted: false,
      ...blockFilter,
      ...visibleFilter,
    };

    // best answer সবসময় প্রথম page-এ আসে। পরের page-এ আবার এলে সেটা দুইবার দেখাত
    if (cursor) {
      matchQuery._id = { $lt: cursor };
      matchQuery.isBestAnswer = { $ne: true };
    }

    const answers = await Answer.find(matchQuery)
      .populate("userId", POPULATE_USER)
      .sort({ isBestAnswer: -1, createdAt: -1 })
      .limit(limit + 1)
      .exec();

    const hasMore = answers.length > limit;
    if (hasMore) answers.pop();

    const totalCount = await Answer.countDocuments({
      questionId,
      isDeleted: false,
      ...blockFilter,
      ...visibleFilter,
    });

    // মালিকের answer-এ moderationNotice বসবে, বাকিদের null
    const shaped = answers.map((a) =>
      withAnswerNotice(
        a,
        !!viewerId && a.userId?._id?.toString() === viewerId.toString(),
      ),
    );

    return res.status(200).json({
      success: true,
      answers: shaped,
      totalCount,
      hasMore,
      nextCursor: hasMore ? answers[answers.length - 1]._id : null,
    });
  } catch (err) {
    console.error("getAnswersByQuestion error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET SINGLE ANSWER =====================
export const getAnswerById = async (req, res) => {
  try {
    const { answerId } = req.validatedData.params;

    const answer = await Answer.findOne({
      _id: answerId,
      isDeleted: false,
    }).populate("userId", POPULATE_USER);

    if (!answer) return res.status(404).json({ message: "Answer not found" });

    // private question-এর উত্তর এই route দিয়ে পাওয়া যাবে না
    const questionPost = await findPublicQuestion(answer.questionId);
    if (!questionPost) {
      return res.status(404).json({ message: "Answer not found" });
    }

    const viewerId = req.user?.id || null;
    const isAdmin = req.user?.role === "admin";
    const isAuthor =
      !!viewerId && answer.userId?._id?.toString() === viewerId.toString();

    // ── auto_hidden: শুধু যে লিখেছে বা admin দেখতে পারবে ──
    if (answer.moderationStatus === "auto_hidden" && !isAuthor && !isAdmin) {
      return res.status(404).json({ message: "Answer not found" });
    }

    // ── hidden / private question: মালিক, answer-এর লেখক বা admin ছাড়া 404 ──
    if (
      isRestrictedQuestion(questionPost) &&
      !isOwnerOf(questionPost, viewerId) &&
      !isAuthor &&
      !isAdmin
    ) {
      return res.status(404).json({ message: "Answer not found" });
    }

    // ── Block check ──
    if (viewerId && answer.userId?._id) {
      const relation = await getBlockRelation(viewerId, answer.userId._id);
      if (relation.any) {
        return res.status(404).json({ message: "Answer not found" });
      }
    }

    return res
      .status(200)
      .json({ success: true, answer: withAnswerNotice(answer, isAuthor) });
  } catch (err) {
    console.error("getAnswerById error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== UPDATE ANSWER =====================
export const updateAnswer = async (req, res) => {
  try {
    const { answerId } = req.validatedData.params;
    const { text: trimmed } = req.validatedData.body; // trim ও দৈর্ঘ্য যাচাই হয়েছে
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const answer = await Answer.findOne({ _id: answerId, isDeleted: false });
    if (!answer) return res.status(404).json({ message: "Answer not found" });

    if (answer.userId.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ message: "You can only edit your own answers" });
    }

    // private question-এর উত্তর শুধু /private-answers দিয়ে edit হবে
    const isPublicQuestion = await Post.exists({
      _id: answer.questionId,
      postType: "question",
    });
    if (!isPublicQuestion) {
      return res.status(404).json({ message: "Answer not found" });
    }

    // ── Moderation: শুধু text বদলালে চেক ──
    const textChanged = trimmed !== answer.text;

    let moderation = { flagged: false, flagType: "none", message: null };
    let runBackground = false;

    if (textChanged) {
      const result = await applyEditModeration(answer, trimmed);
      moderation = result.moderation;
      runBackground = result.runBackground;
    }

    answer.text = trimmed;
    await answer.save();
    await answer.populate("userId", POPULATE_USER);

    // save-এর পরে background-এ যাচাই
    if (runBackground) {
      moderateAnswerInBackground(answer._id, trimmed);
    }

    return res.status(200).json({
      success: true,
      message: "Answer updated successfully",
      answer: withAnswerNotice(answer, true),
      moderation,
    });
  } catch (err) {
    console.error("updateAnswer error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== DELETE ANSWER (Soft Delete) =====================
export const deleteAnswer = async (req, res) => {
  try {
    const { answerId } = req.validatedData.params;
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const answer = await Answer.findOne({ _id: answerId, isDeleted: false });
    if (!answer) return res.status(404).json({ message: "Answer not found" });

    if (answer.userId.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ message: "You can only delete your own answers" });
    }

    // private question-এর উত্তর এখানে মুছলে প্রশ্নের status "answered" থেকে যেত।
    // সেগুলো /private-answers দিয়েই মুছতে হবে
    const isPublicQuestion = await Post.exists({
      _id: answer.questionId,
      postType: "question",
    });
    if (!isPublicQuestion) {
      return res.status(404).json({ message: "Answer not found" });
    }

    answer.isDeleted = true;
    answer.isBestAnswer = false;
    await answer.save();

    return res
      .status(200)
      .json({ success: true, message: "Answer deleted successfully" });
  } catch (err) {
    console.error("deleteAnswer error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== MARK AS BEST ANSWER =====================
export const markBestAnswer = async (req, res) => {
  try {
    const { answerId } = req.validatedData.params;
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const answer = await Answer.findOne({ _id: answerId, isDeleted: false });
    if (!answer) return res.status(404).json({ message: "Answer not found" });

    // hidden answer best করা যাবে না
    if (answer.moderationStatus === "auto_hidden") {
      return res.status(404).json({ message: "Answer not found" });
    }

    const questionPost = await Post.findById(answer.questionId);
    if (!questionPost || questionPost.postType !== "question") {
      return res.status(404).json({ message: "Question post not found" });
    }

    if (questionPost.userid.toString() !== userId.toString()) {
      return res
        .status(403)
        .json({ message: "Only the question owner can mark a best answer" });
    }

    // block থাকলে ওই user-এর answer best করা যাবে না
    const relation = await getBlockRelation(userId, answer.userId);
    if (relation.any) {
      return res.status(404).json({ message: "Answer not found" });
    }

    await Answer.updateMany(
      { questionId: answer.questionId, isBestAnswer: true },
      { isBestAnswer: false },
    );

    answer.isBestAnswer = true;
    await answer.save();
    await answer.populate("userId", POPULATE_USER);

    return res.status(200).json({
      success: true,
      message: "Best answer marked successfully",
      answer: withAnswerNotice(answer, false),
    });
  } catch (err) {
    console.error("markBestAnswer error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== VOTE ANSWER =====================
export const voteAnswer = async (req, res) => {
  try {
    const { answerId } = req.validatedData.params;
    const { voteType } = req.validatedData.body; // শুধু "upvote" বা "downvote"
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const answer = await Answer.findOne({ _id: answerId, isDeleted: false });
    if (!answer) return res.status(404).json({ message: "Answer not found" });

    // hidden answer-এ vote করা যাবে না
    if (answer.moderationStatus === "auto_hidden") {
      return res.status(404).json({ message: "Answer not found" });
    }

    // private question-এর উত্তরে বা দেখা যায় না এমন question-এ vote করা যাবে না
    const questionPost = await findPublicQuestion(answer.questionId);
    if (!canViewQuestion(questionPost, userId)) {
      return res.status(404).json({ message: "Answer not found" });
    }

    // ── Block check: block থাকলে vote করা যাবে না ──
    const relation = await getBlockRelation(userId, answer.userId);
    if (relation.any) {
      return res.status(404).json({ message: "Answer not found" });
    }

    const userObjId = new mongoose.Types.ObjectId(userId);

    if (voteType === "upvote") {
      const alreadyUpvoted = answer.upvotes.some((id) => id.equals(userObjId));
      if (alreadyUpvoted) {
        answer.upvotes.pull(userObjId);
        answer.upvotesCount = Math.max(0, answer.upvotesCount - 1);
      } else {
        answer.upvotes.addToSet(userObjId);
        answer.upvotesCount += 1;
        if (answer.downvotes.some((id) => id.equals(userObjId))) {
          answer.downvotes.pull(userObjId);
          answer.downvotesCount = Math.max(0, answer.downvotesCount - 1);
        }
      }
    } else {
      const alreadyDownvoted = answer.downvotes.some((id) =>
        id.equals(userObjId),
      );
      if (alreadyDownvoted) {
        answer.downvotes.pull(userObjId);
        answer.downvotesCount = Math.max(0, answer.downvotesCount - 1);
      } else {
        answer.downvotes.addToSet(userObjId);
        answer.downvotesCount += 1;
        if (answer.upvotes.some((id) => id.equals(userObjId))) {
          answer.upvotes.pull(userObjId);
          answer.upvotesCount = Math.max(0, answer.upvotesCount - 1);
        }
      }
    }

    await answer.save();

    return res.status(200).json({
      success: true,
      upvotesCount: answer.upvotesCount,
      downvotesCount: answer.downvotesCount,
    });
  } catch (err) {
    console.error("voteAnswer error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET MY ANSWERS =====================
export const getMyAnswers = async (req, res) => {
  try {
    const userId = req.user?.id;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const { limit, cursor } = req.validatedData.query;

    const blockedIds = await getBlockedUserIds(userId);
    const blockedSet = new Set(blockedIds.map((b) => b.toString()));

    // নিজের answer, তাই auto_hidden ও আসবে (notice সহ)
    const matchQuery = { userId, isDeleted: false };
    if (cursor) matchQuery._id = { $lt: cursor };

    const rawAnswers = await Answer.find(matchQuery)
      .populate({
        path: "questionId",
        // userid লাগছে block filter-এর জন্য
        select: "question.questionText postType createdAt userid",
      })
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .exec();

    const hasMore = rawAnswers.length > limit;
    if (hasMore) rawAnswers.pop();

    // pagination ভাঙা এড়াতে cursor raw page-এর শেষ থেকে নেওয়া হচ্ছে
    const nextCursor =
      hasMore && rawAnswers.length > 0
        ? rawAnswers[rawAnswers.length - 1]._id
        : null;

    // প্রশ্নকারী blocked হলে সেই answer আমার list-এও দেখা যাবে না
    const answers = rawAnswers
      .filter((a) => {
        const authorId = a.questionId?.userid?.toString();
        return !(authorId && blockedSet.has(authorId));
      })
      .map((a) => withAnswerNotice(a, true));

    return res.status(200).json({
      success: true,
      answers,
      hasMore,
      nextCursor,
    });
  } catch (err) {
    console.error("getMyAnswers error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ===================== GET ANSWER COUNT =====================
export const getAnswerCount = async (req, res) => {
  try {
    const { questionId } = req.validatedData.params;

    const viewerId = req.user?.id || null;
    const isAdmin = req.user?.role === "admin";

    // private question-এর count এই route দিয়ে পাওয়া যাবে না
    const questionPost = await findPublicQuestion(questionId);
    if (
      !questionPost ||
      (isRestrictedQuestion(questionPost) &&
        !isOwnerOf(questionPost, viewerId) &&
        !isAdmin)
    ) {
      return res.status(404).json({ message: "Question not found" });
    }

    // list-এর সাথে count মেলাতে blocked user-এর আর hidden answer বাদ
    const blockedIds = await getBlockedUserIds(viewerId);

    const count = await Answer.countDocuments({
      questionId,
      isDeleted: false,
      ...(blockedIds.length > 0 && { userId: { $nin: blockedIds } }),
      ...visibleAnswerFilter(viewerId),
    });

    return res.status(200).json({ success: true, questionId, count });
  } catch (err) {
    console.error("getAnswerCount error:", err);
    return res.status(500).json({ message: "Server error" });
  }
};
