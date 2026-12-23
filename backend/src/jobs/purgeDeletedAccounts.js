import cron from "node-cron";
import mongoose from "mongoose";
import User from "../models/usermodel.js";
import Session from "../models/sessionModel.js";
import Post from "../models/postmodel.js";
import Handout from "../models/handoutModel.js";
import Chapter from "../models/chapterModel.js";
import Reaction from "../models/reactionModel.js";
import Follow from "../models/followModel.js";
import Block from "../models/blockModel.js";
import Answer from "../models/answer/answerModel.js";
import Comment from "../models/commentsModel.js";
import SavedItem from "../models/savesystem/savedItemSchema.js";
import SavedCollection from "../models/savesystem/savedCollectionSchema.js";
import { Notification } from "../models/notification/notificationmodel.js";
import Rating from "../models/rating/ratingModel.js";
import { syncHandoutRatingStats } from "../controllers/rating/chapterRatingController.js";

const getDays = (envName) => {
  const days = Number(process.env[envName]);
  return Number.isFinite(days) && days > 0 ? days : 2;
};

const cutoffFor = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

const toIds = (docs) => docs.map((d) => d._id);

const purgeEngagement = async (targetIds) => {
  if (targetIds.length === 0) return;

  const comments = await Comment.find({ postId: { $in: targetIds } })
    .select("_id")
    .lean();
  const commentIds = toIds(comments);

  await Comment.deleteMany({ postId: { $in: targetIds } });
  await Reaction.deleteMany({ postId: { $in: targetIds } });
  await SavedItem.deleteMany({ postId: { $in: targetIds } });

  await Notification.deleteMany({
    $or: [
      { "target.postId": { $in: targetIds } },
      ...(commentIds.length > 0
        ? [{ "target.commentId": { $in: commentIds } }]
        : []),
    ],
  });
};

const purgeAnswers = async (answerIds) => {
  if (answerIds.length === 0) return;

  await Rating.deleteMany({ answerId: { $in: answerIds } });
  await purgeEngagement(answerIds);
  await Answer.deleteMany({ _id: { $in: answerIds } });
};

const purgePosts = async (postIds) => {
  if (postIds.length === 0) return;

  const answers = await Answer.find({ questionId: { $in: postIds } })
    .select("_id")
    .lean();
  await purgeAnswers(toIds(answers));

  await Rating.deleteMany({ questionId: { $in: postIds } });

  await purgeEngagement(postIds);
  await Post.deleteMany({ _id: { $in: postIds } });
};

const purgeHandouts = async (handoutIds) => {
  if (handoutIds.length === 0) return;

  await Rating.deleteMany({ handoutId: { $in: handoutIds } });
  await purgeEngagement(handoutIds);
  await Chapter.deleteMany({ handout: { $in: handoutIds } });
  await Handout.deleteMany({ _id: { $in: handoutIds } });
};

const purgeChapters = async (chapters) => {
  if (chapters.length === 0) return;

  const chapterIds = toIds(chapters);
  const handoutIds = [...new Set(chapters.map((c) => c.handout.toString()))];

  await Rating.deleteMany({ chapterId: { $in: chapterIds } });
  await Chapter.deleteMany({ _id: { $in: chapterIds } });

  for (const handoutId of handoutIds) {
    try {
      const exists = await Handout.exists({ _id: handoutId });
      if (exists) await syncHandoutRatingStats(handoutId);
    } catch (err) {
      console.error("[purge] rating sync ব্যর্থ:", err.message);
    }
  }
};

export const purgeDeletedContent = async () => {
  const cutoff = cutoffFor(getDays("CONTENT_PURGE_DAYS"));

  const posts = await Post.find({
    moderationStatus: "deleted",
    deletedAt: { $ne: null, $lte: cutoff },
  })
    .select("_id")
    .lean();
  await purgePosts(toIds(posts));

  const handouts = await Handout.find({
    isDeleted: true,
    deletedAt: { $ne: null, $lte: cutoff },
  })
    .select("_id")
    .lean();
  await purgeHandouts(toIds(handouts));

  const chapters = await Chapter.find({
    isDeleted: true,
    deletedAt: { $ne: null, $lte: cutoff },
  })
    .select("_id handout")
    .lean();
  await purgeChapters(chapters);

  const answers = await Answer.find({
    isDeleted: true,
    deletedAt: { $ne: null, $lte: cutoff },
  })
    .select("_id")
    .lean();
  await purgeAnswers(toIds(answers));

  const total =
    posts.length + handouts.length + chapters.length + answers.length;
  if (total > 0) {
    console.log(
      `[purge] কনটেন্ট মোছা হলো: post ${posts.length}, handout ${handouts.length}, chapter ${chapters.length}, answer ${answers.length}`,
    );
  }
};

const purgeOneUser = async (user) => {
  const userId = user._id;

  const posts = await Post.find({ userid: userId }).select("_id").lean();
  await purgePosts(toIds(posts));

  const handouts = await Handout.find({ user: userId }).select("_id").lean();
  await purgeHandouts(toIds(handouts));

  const reactions = await Reaction.find({ userId }).select("postId").lean();

  if (reactions.length > 0) {
    const likeOps = reactions.map((r) => ({
      updateOne: {
        filter: { _id: r.postId },
        update: { $inc: { likesCount: -1 } },
      },
    }));
    await Post.bulkWrite(likeOps);
    await Handout.bulkWrite(likeOps);
    await Reaction.deleteMany({ userId });
  }

  await Answer.updateMany(
    { upvotes: userId },
    { $pull: { upvotes: userId }, $inc: { upvotesCount: -1 } },
  );
  await Answer.updateMany(
    { downvotes: userId },
    { $pull: { downvotes: userId }, $inc: { downvotesCount: -1 } },
  );

  await SavedItem.deleteMany({ userId });
  await SavedCollection.deleteMany({ userId });

  await Notification.deleteMany({
    $or: [{ userId }, { actorId: userId }],
  });

  const follows = await Follow.find({
    $or: [{ followerId: userId }, { followingId: userId }],
  })
    .select("followerId followingId")
    .lean();

  const statOps = follows.map((f) =>
    f.followerId.toString() === userId.toString()
      ? {
          updateOne: {
            filter: { _id: f.followingId },
            update: { $inc: { "activityStats.totalFollowers": -1 } },
          },
        }
      : {
          updateOne: {
            filter: { _id: f.followerId },
            update: { $inc: { "activityStats.totalFollowing": -1 } },
          },
        },
  );
  if (statOps.length > 0) await User.bulkWrite(statOps);

  await Follow.deleteMany({
    $or: [{ followerId: userId }, { followingId: userId }],
  });

  await Block.deleteMany({
    $or: [{ blocker: userId }, { blocked: userId }],
  });

  // login session ও ডিভাইসের তথ্য
  await Session.deleteMany({ user: userId });

  await User.deleteOne({ _id: userId, accountStatus: "deleted" });
};

export const purgeDeletedAccounts = async () => {
  const days = getDays("ACCOUNT_PURGE_DAYS");

  const users = await User.find({
    accountStatus: "deleted",
    deletedAt: { $ne: null, $lte: cutoffFor(days) },
  })
    .select("_id username")
    .lean();

  if (users.length === 0) return;

  console.log(
    `[purge] ${users.length} টি অ্যাকাউন্ট মুছতে হবে (${days} দিনের পুরনো)`,
  );

  for (const user of users) {
    try {
      await purgeOneUser(user);
      console.log(`[purge] মুছে গেছে: ${user.username}`);
    } catch (err) {
      console.error(`[purge] ব্যর্থ: ${user.username}`, err.message);
    }
  }
};

let running = false;

export const runAllPurges = async () => {
  if (running) return;
  running = true;

  try {
    await purgeDeletedAccounts();
    await purgeDeletedContent();
  } catch (err) {
    console.error("[purge] job error:", err.message);
  } finally {
    running = false;
  }
};

export const startAccountPurgeJob = () => {
  cron.schedule("0 * * * *", () => {
    runAllPurges();
  });

  setTimeout(() => {
    if (mongoose.connection.readyState === 1) runAllPurges();
  }, 30 * 1000);

  console.log(
    `[purge] job চালু (অ্যাকাউন্ট: ${getDays("ACCOUNT_PURGE_DAYS")} দিন, কনটেন্ট: ${getDays("CONTENT_PURGE_DAYS")} দিন)`,
  );
};
