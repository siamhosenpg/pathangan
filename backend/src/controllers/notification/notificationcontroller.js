import mongoose from "mongoose";
import { Notification } from "../../models/notification/notificationmodel.js";
import User from "../../models/usermodel.js";
import { sendPushNotification } from "../../utils/sendPushNotification.js";
import {
  getBlockedUserIds,
  getBlockRelation,
} from "../../helpers/blockHelper.js";

// ===================== PUSH MESSAGE MAP =====================
const getPushMessage = (type, actorName) => {
  const messages = {
    follow: {
      title: "New follower",
      body: `${actorName} started following you`,
    },
    like: {
      title: "New Support",
      body: `${actorName} supported your post`,
    },
    comment: {
      title: "New comment",
      body: `${actorName} commented on your post`,
    },
    reply: {
      title: "New reply",
      body: `${actorName} replied to your comment`,
    },
    rating: {
      title: "New rating",
      body: `${actorName} rated your answer`,
    },
    share: {
      title: "New share",
      body: `${actorName} shared your post`,
    },
  };

  return messages[type] || { title: "New notification", body: actorName };
};

const sendPushForNotification = async ({
  userId,
  actorId,
  type,
  postId,
  commentId,
}) => {
  try {
    const [recipient, actor] = await Promise.all([
      User.findById(userId).select("pushToken").lean(),
      User.findById(actorId).select("name username userid profileImage").lean(),
    ]);

    if (!recipient?.pushToken || !actor?.name) return;

    const { title, body } = getPushMessage(type, actor.name);

    await sendPushNotification({
      pushToken: recipient.pushToken,
      title,
      body,
      imageUrl: actor.profileImage || null,
      data: {
        type,
        postId: postId ? postId.toString() : "",
        commentId: commentId ? commentId.toString() : "",
        actorId: actorId.toString(),
        // follow নোটিফিকেশনে প্রোফাইল খুলতে লাগবে
        actorUsername: actor.username || "",
        actorUserid: actor.userid ? String(actor.userid) : "",
      },
    });
  } catch (pushErr) {
    // push fail hole main flow atkabe na
    console.error("Push notification error:", pushErr);
  }
};

/**
 * 🔔 Create Notification — internal service function
 */
export const createNotification = async ({
  userId,
  type,
  actorId,
  postId = null,
  commentId = null,
}) => {
  try {
    if (userId.toString() === actorId.toString()) return;

    // ── Block check: দুই জনের মধ্যে block থাকলে notification/push কিছুই যাবে না ──
    const relation = await getBlockRelation(userId, actorId);
    if (relation.any) return;

    const duplicateQuery = {
      userId,
      actorId,
      type,
      "target.postId": postId,
      "target.commentId": commentId,
    };

    if (type !== "follow") {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      duplicateQuery.createdAt = { $gte: oneHourAgo };
    }

    const duplicate = await Notification.findOne(duplicateQuery);
    if (duplicate) return;

    await Notification.create({
      userId,
      type,
      actorId,
      target: { postId, commentId },
    });

    // response-ke block na kore background-e push pathao
    sendPushForNotification({ userId, actorId, type, postId, commentId });
  } catch (error) {
    console.error("createNotification error:", error);
  }
};

/**
 * GET /api/notifications
 */
export const getMyNotifications = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 10, 50);
    const cursor = req.query.cursor;

    const query = { userId: req.user.id };

    // block করা user-এর পুরনো notification-ও লুকানো
    const blockedIds = await getBlockedUserIds(req.user.id);
    if (blockedIds.length > 0) query.actorId = { $nin: blockedIds };

    if (cursor) {
      if (!mongoose.Types.ObjectId.isValid(cursor)) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid cursor" });
      }
      query._id = { $lt: new mongoose.Types.ObjectId(cursor) };
    }

    const notifications = await Notification.find(query)
      .populate(
        "actorId",
        "name username profileImage greenmarkVerified gender",
      )
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = notifications.length > limit;
    if (hasMore) notifications.pop();

    const nextCursor = hasMore
      ? notifications[notifications.length - 1]._id
      : null;

    return res.status(200).json({
      success: true,
      notifications,
      nextCursor,
      hasMore,
    });
  } catch (error) {
    console.error("getMyNotifications error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/notifications/:id/read
 */
export const markAsRead = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid notification id" });
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId: req.user.id },
      { read: true },
      { new: true },
    );

    if (!notification) {
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    }

    return res.status(200).json({ success: true, message: "Marked as read" });
  } catch (error) {
    console.error("markAsRead error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * PATCH /api/notifications/read-all
 */
export const markAllAsRead = async (req, res) => {
  try {
    await Notification.updateMany(
      { userId: req.user.id, read: false },
      { read: true },
    );

    return res
      .status(200)
      .json({ success: true, message: "All notifications marked as read" });
  } catch (error) {
    console.error("markAllAsRead error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * GET /api/notifications/unread-count
 */
export const getUnreadNotificationCount = async (req, res) => {
  try {
    // লিস্টের সাথে মেলাতে blocked user-এর notification গোনা হচ্ছে না
    const blockedIds = await getBlockedUserIds(req.user.id);

    const count = await Notification.countDocuments({
      userId: req.user.id,
      read: false,
      ...(blockedIds.length > 0 && { actorId: { $nin: blockedIds } }),
    });

    return res.status(200).json({ success: true, count });
  } catch (error) {
    console.error("getUnreadNotificationCount error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * DELETE /api/notifications/:id
 */
export const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid notification id" });
    }

    const notification = await Notification.findOneAndDelete({
      _id: id,
      userId: req.user.id,
    });

    if (!notification) {
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    }

    return res
      .status(200)
      .json({ success: true, message: "Notification deleted" });
  } catch (error) {
    console.error("deleteNotification error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * DELETE /api/notifications/delete-all
 */
export const deleteAllNotifications = async (req, res) => {
  try {
    await Notification.deleteMany({ userId: req.user.id });

    return res
      .status(200)
      .json({ success: true, message: "All notifications deleted" });
  } catch (error) {
    console.error("deleteAllNotifications error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
