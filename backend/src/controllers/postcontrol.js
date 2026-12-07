import Post from "../models/postmodel.js";
import Reaction from "../models/reactionModel.js";
import { uploadMedia } from "../utils/uploadToCloudinary.js";
import { getBlockedUserIds } from "../helpers/blockHelper.js";
import { checkBadText } from "../helpers/moderation/badTextFilter.js";
import { buildModerationNotice } from "../helpers/moderation/moderationNotice.js";
import {
  validateNormalPost,
  validateQuestion,
} from "../helpers/postValidation.js";
import {
  DEFAULT_CATEGORIES,
  categorizePost,
  categorizeInBackground,
  getTextForAnalysis,
  getLocalCheckText,
  isAutoFlagged,
  flagEntry,
  pendingCategorization,
} from "../helpers/moderation/postModeration.js";

// ===================== ছোট helper =====================

// একসাথে সর্বোচ্চ `limit` টা কাজ চালায়, ফলাফলের ক্রম ঠিক রাখে
const runWithLimit = async (items, limit, worker) => {
  const results = new Array(items.length);
  let next = 0;

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const i = next++;
        if (i >= items.length) return;
        results[i] = await worker(items[i], i);
      }
    },
  );

  await Promise.all(runners);
  return results;
};

// একসাথে কয়টা ছবি আপলোড হবে (RAM কম হলে ২ করুন, ভালো হলে ৪-৫)
const IMAGE_UPLOAD_CONCURRENCY = 3;

// নতুন post বানানোর সময় moderation-এর অংশ একই নিয়মে তৈরি
// draft: { postType, content | question | course } (শুধু যাচাইয়ের জন্য)
function buildModerationFields(draft) {
  const local = checkBadText(getLocalCheckText(draft));
  const text = getTextForAnalysis(draft);
  const shouldCategorize = !local.flagged && !!text;

  const fields = {
    // category বের হওয়ার অপেক্ষায় থাকলে [], আর text না থাকলে (বা আগেই flagged) default
    categories: shouldCategorize ? [] : [...DEFAULT_CATEGORIES],
    // Gemini ব্যর্থ হলে বা server বন্ধ হলে ৫ মিনিট পরে job আবার চেষ্টা করবে
    ...(shouldCategorize ? pendingCategorization() : {}),
  };

  // Local filter কিছু পেলে সরাসরি auto_hidden, Gemini call হবে না
  if (local.flagged) {
    fields.moderationStatus = "auto_hidden";
    fields.moderationHistory = [flagEntry("local_filter", local.flagType)];
  }

  return { local, shouldCategorize, fields };
}

const moderationResponse = (local) => ({
  flagged: local.flagged,
  flagType: local.flagType,
  message: local.message,
});

// ===================== GET SINGLE POST BY MONGODB _ID =====================
export const getPostById = async (req, res) => {
  try {
    // id-র format (ObjectId) validate middleware আগেই যাচাই করেছে
    const { id } = req.validatedData.params;

    const post = await Post.findOne({
      _id: id,
      moderationStatus: { $nin: ["deleted", "removed"] },
    })
      .populate(
        "userid",
        "name username greenmarkVerified bio profileImage gender",
      )
      .lean();

    if (!post) return res.status(404).json({ message: "Post not found" });

    const userId = req.user?.id || null;
    const isAdmin = req.user?.role === "admin";

    const authorId = post.userid?._id?.toString();
    const isOwner = !!userId && authorId === userId.toString();

    // ── auto_hidden / hidden / private: শুধু মালিক বা admin দেখতে পারবে ──
    const restricted =
      ["auto_hidden", "hidden"].includes(post.moderationStatus) ||
      post.privacy !== "public";

    if (restricted && !isOwner && !isAdmin) {
      return res.status(404).json({ message: "Post not found" });
    }

    // ── Block check (login না থাকলেও চেক হবে) ──
    const blockedIds = await getBlockedUserIds(userId);
    const blockedSet = new Set(blockedIds.map((b) => b.toString()));

    if (authorId && blockedSet.has(authorId)) {
      return res.status(404).json({ message: "Post not found" });
    }

    // ── Reaction check ──
    let isReacted = false;

    if (userId) {
      const reaction = await Reaction.findOne({
        userId,
        postId: post._id,
      }).lean();
      isReacted = !!reaction;
    }

    // ── মালিক হলে moderation বার্তা ──
    const moderationNotice = isOwner ? buildModerationNotice(post) : null;

    // এই তথ্য শুধু admin দেখতে পাবে
    if (!isAdmin) {
      delete post.moderationHistory;
      delete post.reportCount;
    }

    res.json({ ...post, isReacted, moderationNotice });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ===================== CREATE NORMAL POST =====================
export const createPost = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Login required" });
    }

    // createPostSchema আগেই যাচাই + trim করেছে; privacy না দিলে "public"
    const {
      text = "",
      title = "",
      location = "",
      tags = [],
      mentions = [],
      privacy,
    } = req.validatedData.body;
    const files = req.files || [];

    // ── নিয়ম যাচাই (প্রকল্পের নিজস্ব নিয়ম): ফাইল আপলোডের আগে, যাতে বৃথা আপলোড না হয় ──
    const validationError = validateNormalPost({ title, text });
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }

    let mediaUrls = [];
    let contentType = "text";
    let videoMeta = null;

    if (files.length > 0) {
      const images = files.filter((f) => f.mimetype.startsWith("image"));
      const videos = files.filter((f) => f.mimetype.startsWith("video"));
      const audios = files.filter((f) => f.mimetype.startsWith("audio"));

      if (images.length > 0 && videos.length > 0) {
        return res.status(400).json({
          message: "You can upload either images or a video, not both",
        });
      }
      if (videos.length > 1) {
        return res.status(400).json({ message: "Only one video is allowed" });
      }
      if (audios.length > 1) {
        return res.status(400).json({ message: "Only one audio is allowed" });
      }

      if (images.length > 0) {
        contentType = "image";
        // একসাথে সব না, IMAGE_UPLOAD_CONCURRENCY টা করে আপলোড
        const results = await runWithLimit(
          images,
          IMAGE_UPLOAD_CONCURRENCY,
          (f) =>
            uploadMedia(f, {
              baseFolder: "posts",
              username: req.user.username,
            }),
        );
        mediaUrls = results.map((r) => r.url);
      }
      if (videos.length === 1) {
        contentType = "video";
        const result = await uploadMedia(videos[0], {
          baseFolder: "posts",
          username: req.user.username,
        });
        mediaUrls = [result.url];
        if (result.width && result.height) {
          videoMeta = { width: result.width, height: result.height };
        }
      }
      if (audios.length === 1) {
        contentType = "audio";
        const result = await uploadMedia(audios[0], {
          baseFolder: "posts",
          username: req.user.username,
        });
        mediaUrls = [result.url];
      }
    }

    const content = {
      title,
      text,
      media: mediaUrls,
      type: contentType,
      location,
      tags,
      mentions,
      videoMeta,
    };

    // title, text, tags, location, mentions সব local filter-এ যাবে; Gemini-তে শুধু title + text
    const { local, shouldCategorize, fields } = buildModerationFields({
      postType: "post",
      content,
    });

    // ── ধাপ ১: আগে post save ──
    const newPost = await Post.create({
      userid: req.user.id,
      postType: "post",
      content,
      ...fields,
      privacy,
    });

    await newPost.populate(
      "userid",
      "name username greenmarkVerified profileImage",
    );

    // ── ধাপ ২: save-এর পরে background-এ Gemini দিয়ে category ──
    if (shouldCategorize) categorizeInBackground(newPost._id);

    res.status(201).json({
      success: true,
      post: newPost,
      moderation: moderationResponse(local),
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// ===================== CREATE QUESTION POST =====================
export const createQuestionPost = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Login required" });
    }

    // createQuestionSchema আগেই যাচাই + trim করেছে
    const { questionText, tags = [], privacy } = req.validatedData.body;

    // ── নিয়ম যাচাই (প্রকল্পের নিজস্ব নিয়ম): খালি থাকলে এবং ৫০ অক্ষরের কম হলে ──
    const questionError = validateQuestion(questionText);
    if (questionError) {
      return res.status(400).json({ message: questionError });
    }

    const question = { questionText, tags };

    const { local, shouldCategorize, fields } = buildModerationFields({
      postType: "question",
      question,
    });

    const newPost = await Post.create({
      userid: req.user.id,
      postType: "question",
      question,
      ...fields,
      privacy,
    });

    await newPost.populate(
      "userid",
      "name username greenmarkVerified profileImage",
    );

    if (shouldCategorize) categorizeInBackground(newPost._id);

    res.status(201).json({
      success: true,
      post: newPost,
      moderation: moderationResponse(local),
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// ===================== CREATE COURSE POST =====================
export const createCoursePost = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Login required" });
    }

    // createCourseSchema আগেই যাচাই করেছে: title আবশ্যক, price সংখ্যা ও >= 0
    const {
      title,
      description = "",
      price = 0,
      tags = [],
      privacy,
    } = req.validatedData.body;
    const files = req.files || [];

    let courseMedia = [];

    if (files.length > 0) {
      const images = files.filter((f) => f.mimetype.startsWith("image"));
      const videos = files.filter((f) => f.mimetype.startsWith("video"));

      if (videos.length > 1) {
        return res.status(400).json({ message: "Only one video is allowed" });
      }

      // একসাথে সব না, IMAGE_UPLOAD_CONCURRENCY টা করে আপলোড
      const imageUploads = await runWithLimit(
        images,
        IMAGE_UPLOAD_CONCURRENCY,
        async (file) => {
          const result = await uploadMedia(file, {
            baseFolder: "courses",
            username: req.user.username,
          });
          return { type: "image", url: result.url };
        },
      );

      const videoUploads = await Promise.all(
        videos.map(async (file) => {
          const result = await uploadMedia(file, {
            baseFolder: "courses",
            username: req.user.username,
          });
          return { type: "video", url: result.url };
        }),
      );

      courseMedia = [...imageUploads, ...videoUploads];
    }

    const course = {
      title,
      description,
      media: courseMedia,
      price,
      tags,
    };

    const { local, shouldCategorize, fields } = buildModerationFields({
      postType: "course",
      course,
    });

    const newPost = await Post.create({
      userid: req.user.id,
      postType: "course",
      course,
      ...fields,
      privacy,
    });

    await newPost.populate(
      "userid",
      "name username greenmarkVerified profileImage",
    );

    if (shouldCategorize) categorizeInBackground(newPost._id);

    res.status(201).json({
      success: true,
      post: newPost,
      moderation: moderationResponse(local),
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

// ===================== UPDATE POST =====================
export const updatePost = async (req, res) => {
  try {
    const { id } = req.validatedData.params;
    // শুধু অনুমোদিত field-ই এখানে আসবে (media, type ইত্যাদি বদলানো যাবে না)
    const { content, question, course, privacy } = req.validatedData.body;

    const post = await Post.findOne({
      _id: id,
      moderationStatus: { $nin: ["deleted", "removed"] },
    });

    if (!post) return res.status(404).json({ message: "Post not found" });

    if (req.user.id.toString() !== post.userid.toString()) {
      return res
        .status(403)
        .json({ message: "You can only edit your own posts" });
    }

    // edit-এর আগের অবস্থা মনে রাখা, পরে তুলনা করার জন্য
    const oldText = getTextForAnalysis(post);
    const oldLocal = getLocalCheckText(post);

    // ── পাঠানো field গুলোই শুধু বসানো হবে ──
    if (post.postType === "post" && content) {
      if (content.title !== undefined) post.content.title = content.title;
      if (content.text !== undefined) post.content.text = content.text;
      if (content.location !== undefined) {
        post.content.location = content.location;
      }
      if (content.tags !== undefined) post.content.tags = content.tags;
      if (content.mentions !== undefined) {
        post.content.mentions = content.mentions;
      }
    }

    if (post.postType === "question" && question) {
      if (question.questionText !== undefined) {
        post.question.questionText = question.questionText;
      }
      if (question.tags !== undefined) post.question.tags = question.tags;
    }

    if (post.postType === "course" && course) {
      if (course.title !== undefined) post.course.title = course.title;
      if (course.description !== undefined) {
        post.course.description = course.description;
      }
      if (course.price !== undefined) post.course.price = course.price;
      if (course.tags !== undefined) post.course.tags = course.tags;
    }

    if (privacy !== undefined) post.privacy = privacy;

    // ── নিয়ম যাচাই (প্রকল্পের নিজস্ব নিয়ম, edit-এর পরের অবস্থা দেখে) ──
    if (post.postType === "post") {
      const editError = validateNormalPost({
        title: post.content?.title ?? "",
        text: post.content?.text ?? "",
      });
      if (editError) return res.status(400).json({ message: editError });
    }
    if (post.postType === "question") {
      const editError = validateQuestion(post.question?.questionText ?? "");
      if (editError) return res.status(400).json({ message: editError });
    }

    // ── Moderation: text বা tags/location/mentions বদলালে চেক ──
    const newText = getTextForAnalysis(post);
    const newLocal = getLocalCheckText(post);
    const textChanged = newText !== oldText;
    const localChanged = newLocal !== oldLocal;

    let moderation = { flagged: false, flagType: "none", message: null };
    let runBackground = false;

    if (textChanged || localChanged) {
      const local = checkBadText(newLocal);

      if (local.flagged) {
        // ১) Local filter কিছু পেয়েছে: API call ছাড়াই auto_hidden
        moderation = local;
        post.categories = [...DEFAULT_CATEGORIES];
        post.categorizationStatus = "done";
        post.categorizeRetryAt = null;

        if (
          ["active", "under_review"].includes(post.moderationStatus) ||
          isAutoFlagged(post)
        ) {
          post.moderationStatus = "auto_hidden";
          post.moderationHistory.push(
            flagEntry("local_filter", local.flagType),
          );
        }
      } else if (isAutoFlagged(post)) {
        // ২) আগে system hide করেছিল, এখন লেখা পরিষ্কার:
        //    Gemini দিয়ে যাচাই করে তারপর ফিরিয়ে আনা হবে
        const analysis = await categorizePost(newText);

        const restore = () => {
          post.moderationStatus = "active";
          post.moderationHistory.push({
            status: "active",
            changedBy: null,
            changedAt: new Date(),
            reason: "edited_clean",
            note: "auto_restored",
          });
        };

        if (analysis.failed) {
          // যাচাই করা গেল না, তবে local filter পরিষ্কার বলেছে।
          // post ফিরে আসবে, আর ৫ মিনিট পরে আবার যাচাই হবে
          restore();
          Object.assign(post, pendingCategorization());
          runBackground = true;
        } else {
          post.categories = analysis.categories;
          post.categorizationStatus = "done";
          post.categorizeRetryAt = null;

          if (analysis.flagged) {
            moderation = {
              flagged: true,
              flagType: analysis.flagType,
              message: analysis.message,
            };
          } else {
            restore();
          }
        }
      } else if (textChanged) {
        if (newText) {
          // ৩) সাধারণ edit: save-এর পরে background-এ category update
          //    (পুরোনো category নতুন ফল আসা পর্যন্ত থাকবে)
          Object.assign(post, pendingCategorization());
          runBackground = true;
        } else {
          // ৪) সব text মুছে ফেলা হয়েছে
          post.categories = [...DEFAULT_CATEGORIES];
          post.categorizationStatus = "done";
          post.categorizeRetryAt = null;
        }
      }
    }

    const updatedPost = await post.save();
    await updatedPost.populate(
      "userid",
      "name username greenmarkVerified profileImage",
    );

    if (runBackground) categorizeInBackground(updatedPost._id);

    res.json({ success: true, post: updatedPost, moderation });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// ===================== SOFT DELETE POST =====================
export const deletePost = async (req, res) => {
  try {
    const { id } = req.validatedData.params;
    const userId = req.user?.id;
    const userRole = req.user?.role;

    if (!userId) return res.status(401).json({ message: "Login required" });

    const post = await Post.findOne({
      _id: id,
      moderationStatus: { $nin: ["deleted"] },
    });

    if (!post) return res.status(404).json({ message: "Post not found" });

    const isOwner = post.userid.toString() === userId.toString();
    const isAdmin = userRole === "admin";

    if (!isOwner && !isAdmin) {
      return res
        .status(403)
        .json({ message: "You can only delete your own posts" });
    }

    const reason = isAdmin && !isOwner ? "admin_removed" : "user_request";

    await Post.findByIdAndUpdate(id, {
      moderationStatus: "deleted",
      deletedAt: new Date(),
      deletedBy: userId,
      $push: {
        moderationHistory: {
          status: "deleted",
          changedBy: userId,
          changedAt: new Date(),
          reason,
        },
      },
    });

    res.json({ success: true, message: "Post deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// ===================== GET POST COUNT BY USERID =====================
export const getPostCountByUserId = async (req, res) => {
  try {
    // userid (MongoDB _id) এর format validate middleware আগেই যাচাই করেছে
    const { userid } = req.validatedData.params;

    const viewerId = req.user?.id || null;
    const isOwner = !!viewerId && viewerId.toString() === userid.toString();

    // মালিক নিজের count-এ private ও auto_hidden দেখবে, অন্যরা শুধু public ও দেখা যায় এমন post
    const query = isOwner
      ? { userid, moderationStatus: { $nin: ["deleted", "removed"] } }
      : {
          userid,
          privacy: "public",
          moderationStatus: {
            $nin: ["deleted", "removed", "auto_hidden", "hidden"],
          },
        };

    const count = await Post.countDocuments(query);

    return res.status(200).json({ userid, count });
  } catch (err) {
    return res.status(500).json({ message: "Server error" });
  }
};
