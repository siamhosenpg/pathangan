import bcrypt from "bcryptjs";
import User from "../models/usermodel.js";
import {
  listSessions,
  revokeSession,
  revokeOtherSessions,
  revokeAllSessions,
} from "../services/sessionService.js";

const clearTokenCookie = (res) =>
  res.clearCookie("token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    path: "/",
  });

const toClient = (s, currentSid) => ({
  id: String(s._id),
  deviceName: s.deviceName,
  platform: s.platform,
  os: s.os,
  browser: s.browser,
  appVersion: s.appVersion,
  ip: s.ip,
  loggedInAt: s.createdAt,
  lastActiveAt: s.lastActiveAt,
  loggedOutAt: s.revokedAt,
  logoutReason: s.revokedReason,
  isCurrent: String(s._id) === currentSid,
});

const fail = (res, label, err) => {
  console.error(`${label} error:`, err);
  return res.status(500).json({ message: "Server error" });
};

export const getSessions = async (req, res) => {
  try {
    const { active, history } = await listSessions(req.user.id);
    return res.status(200).json({
      sessions: active.map((s) => toClient(s, req.user.sid)),
      history: history.map((s) => toClient(s, req.user.sid)),
    });
  } catch (err) {
    return fail(res, "getSessions", err);
  }
};

export const logoutSession = async (req, res) => {
  try {
    const { sessionId } = req.validatedData.params;
    const result = await revokeSession(
      req.user.id,
      sessionId,
      "removed_by_user",
    );

    if (result.modifiedCount === 0) {
      return res.status(404).json({ message: "Session not found" });
    }

    const loggedOutCurrent = sessionId === req.user.sid;
    if (loggedOutCurrent) clearTokenCookie(res);

    return res
      .status(200)
      .json({ message: "Device logged out", loggedOutCurrent });
  } catch (err) {
    return fail(res, "logoutSession", err);
  }
};

export const logoutOtherSessions = async (req, res) => {
  try {
    const result = await revokeOtherSessions(
      req.user.id,
      req.user.sid,
      "removed_by_user",
    );
    return res.status(200).json({
      message: "Logged out from other devices",
      count: result.modifiedCount,
    });
  } catch (err) {
    return fail(res, "logoutOtherSessions", err);
  }
};

export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.validatedData.body;
    const user = await User.findById(req.user.id).select("+password");

    if (!user?.password) {
      return res
        .status(400)
        .json({
          message: "This account signs in with Google and has no password",
        });
    }

    // 401 নয়, 400 (অ্যাপ 401 পেলে logout করে দেয়)
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ message: "Use a different new password" });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          password: hashed,
          "security.lastPasswordChange": new Date(),
        },
      },
    );

    // এই ডিভাইসসহ সব জায়গা থেকে logout
    await revokeAllSessions(user._id, "password_changed");
    clearTokenCookie(res);

    return res
      .status(200)
      .json({ message: "Password changed. Please log in again" });
  } catch (err) {
    return fail(res, "changePassword", err);
  }
};
