import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import Session from "../models/sessionModel.js";
import { generateToken } from "../utils/generateToken.js";
import { getDeviceInfo } from "../utils/deviceInfo.js";

const DAY = 24 * 60 * 60 * 1000;
const HISTORY_DAYS = 30;
const TOUCH_AFTER = 5 * 60 * 1000;

const activeFilter = () => ({
  revokedAt: null,
  expiresAt: { $gt: new Date() },
});

// session তৈরি করে token ফেরত দেয়
export const createSession = async (req, user) => {
  const device = getDeviceInfo(req);
  const sid = new mongoose.Types.ObjectId();

  const token = generateToken({
    id: String(user._id),
    sid: String(sid),
    role: user.role,
    username: user.username,
    greenmarkVerified: user.greenmarkVerified || false,
  });
  const expiresAt = new Date(jwt.decode(token).exp * 1000);

  // একই ডিভাইস থেকে আবার login করলে আগের session সরে যাবে
  if (device.deviceId) {
    await Session.deleteMany({ user: user._id, deviceId: device.deviceId });
  }

  await Session.create({
    _id: sid,
    user: user._id,
    ...device,
    expiresAt,
    purgeAt: expiresAt,
  });

  return token;
};

export const findActiveSession = (sid, userId) =>
  Session.findOne({ _id: sid, user: userId, ...activeFilter() })
    .select("lastActiveAt")
    .lean();

export const touchSession = (session, req) => {
  if (Date.now() - new Date(session.lastActiveAt).getTime() < TOUCH_AFTER)
    return;

  Session.updateOne(
    { _id: session._id },
    { $set: { lastActiveAt: new Date(), ip: req.ip } },
  ).catch((err) => console.error("touchSession error:", err));
};

const revoke = (filter, reason) =>
  Session.updateMany(
    { ...filter, revokedAt: null },
    {
      $set: {
        revokedAt: new Date(),
        revokedReason: reason,
        purgeAt: new Date(Date.now() + HISTORY_DAYS * DAY),
      },
      $unset: { pushToken: 1 },
    },
  );

export const revokeSession = (userId, sid, reason) =>
  revoke({ _id: sid, user: userId }, reason);

export const revokeOtherSessions = (userId, currentSid, reason) =>
  revoke({ user: userId, _id: { $ne: currentSid } }, reason);

export const revokeAllSessions = (userId, reason) =>
  revoke({ user: userId }, reason);

export const listSessions = async (userId) => {
  const [active, history] = await Promise.all([
    Session.find({ user: userId, ...activeFilter() })
      .sort({ lastActiveAt: -1 })
      .lean(),
    Session.find({ user: userId, revokedAt: { $ne: null } })
      .sort({ revokedAt: -1 })
      .limit(20)
      .lean(),
  ]);
  return { active, history };
};

export const setSessionPushToken = async (userId, sid, pushToken) => {
  // একই ফোনে account বদলালে আগের session থেকে token সরবে
  await Session.updateMany(
    { pushToken, _id: { $ne: sid } },
    { $unset: { pushToken: 1 } },
  );
  await Session.updateOne({ _id: sid, user: userId }, { $set: { pushToken } });
};

export const clearSessionPushToken = (userId, sid) =>
  Session.updateOne({ _id: sid, user: userId }, { $unset: { pushToken: 1 } });

export const removeDeadPushToken = (pushToken) =>
  Session.updateMany({ pushToken }, { $unset: { pushToken: 1 } });

export const getPushTokens = (userId) =>
  Session.distinct("pushToken", {
    user: userId,
    pushToken: { $type: "string" },
    ...activeFilter(),
  });
