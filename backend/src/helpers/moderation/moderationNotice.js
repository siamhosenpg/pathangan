import { isAutoFlagged } from "./postModeration.js";

const MESSAGES = {
  obscene:
    "Your post contains inappropriate language, so it has been temporarily hidden from others. Edit it to fix the issue and it will be shown again.",
  harmful:
    "Your post contains harmful content, so it has been temporarily hidden from others. Edit it to fix the issue and it will be shown again.",
  obscene_and_harmful:
    "Your post contains inappropriate language and harmful content, so it has been temporarily hidden from others. Edit it to fix the issue and it will be shown again.",
  flagged_default:
    "Your post has been temporarily hidden from others because of our community guidelines. If you edit it, it will be reviewed again.",
  reported:
    "Your post has been temporarily hidden while we review it against our community guidelines. We will let you know when the review is finished.",
};

// ভেতরের (moderation / retry / delete) field, যেগুলো কোনো client-এর response-এ যাবে না
const INTERNAL_FIELDS = [
  "moderationHistory",
  "reportCount",
  "categorizationStatus",
  "categorizationAttempts",
  "categorizeRetryAt",
  "autoHiddenAt",
  "deletedBy",
  "removedBy",
  "removalReason",
];

// auto_hidden না হলে null ফেরত দেয়
// lean object এবং mongoose document দুটোতেই কাজ করে
export function buildModerationNotice(post) {
  if (!post || post.moderationStatus !== "auto_hidden") return null;

  // system নিজে (local filter / AI) hide করেছে
  if (isAutoFlagged(post)) {
    const history = post.moderationHistory || [];
    const last = history[history.length - 1];
    const flagType = last?.note;

    return {
      type: "flagged",
      flagType: flagType || "unknown",
      message: MESSAGES[flagType] || MESSAGES.flagged_default,
    };
  }

  // report-এর কারণে auto_hidden হয়েছে
  return {
    type: "reported",
    flagType: "reported",
    message: MESSAGES.reported,
  };
}

// মালিক হলে notice বসায়, আর সবার response থেকে ভেতরের field সরিয়ে দেয়
// lean object ও mongoose document দুটোই নেয়, plain object ফেরত দেয়
export function attachModerationNotice(post, isOwner) {
  const obj = post?.toObject ? post.toObject() : { ...post };
  // notice বানাতে moderationHistory লাগে, তাই আগে বানিয়ে তারপর সরানো
  obj.moderationNotice = isOwner ? buildModerationNotice(obj) : null;
  for (const field of INTERNAL_FIELDS) delete obj[field];
  return obj;
}
