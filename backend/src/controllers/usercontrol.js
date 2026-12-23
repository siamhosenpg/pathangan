import User from "../models/usermodel.js";
import bcrypt from "bcryptjs";
import { getBlockedUserIds, getBlockRelation } from "../helpers/blockHelper.js";
import { TERMS_VERSION } from "../config/terms.js";
import {
  PUBLIC_USER_SELECT,
  OWNER_USER_SELECT,
  toPublicUser,
  toOwnerUser,
} from "../helpers/serializer/userSerializer.js";
import {
  setSessionPushToken,
  clearSessionPushToken,
  revokeAllSessions,
} from "../services/sessionService.js";

const DEFAULT_ACTIVITY_STATS = {
  totalRating: 0,
  averageRating: 0,
  totalPosts: 0,
  totalLikesGiven: 0,
  totalLikesReceived: 0,
  totalComments: 0,
  totalFollowers: 0,
  totalFollowing: 0,
};

const serverError = (res, label, err, message = "Server error") => {
  console.error(`${label} error:`, err);
  return res.status(500).json({ message });
};

const buildProfileResponse = async (myId, user) => {
  const isOwner = !!myId && myId.toString() === user._id.toString();

  if (myId && !isOwner) {
    const relation = await getBlockRelation(myId, user._id);

    if (relation.blockedMe) {
      return { status: 404, body: { message: "User not found" } };
    }

    if (relation.blockedByMe) {
      return {
        status: 200,
        body: {
          _id: user._id,
          userid: user.userid,
          username: user.username,
          name: user.name,
          profileImage: user.profileImage,
          isBlockedByMe: true,
        },
      };
    }
  }

  const profile = isOwner ? toOwnerUser(user) : toPublicUser(user);
  profile.activityStats = {
    ...DEFAULT_ACTIVITY_STATS,
    ...(profile.activityStats || {}),
  };

  return { status: 200, body: profile };
};

// ===================== GET ALL USERS =====================
export const getUsers = async (req, res) => {
  try {
    const { page, limit } = req.validatedData.query;

    const blockedIds = await getBlockedUserIds(req.user?.id);

    const users = await User.find({
      accountStatus: { $nin: ["deleted", "banned", "deactivated"] },
      ...(blockedIds.length > 0 && { _id: { $nin: blockedIds } }),
    })
      .select(PUBLIC_USER_SELECT)
      .sort({ _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    res.status(200).json(users);
  } catch (err) {
    return serverError(res, "getUsers", err);
  }
};

// ===================== GET SINGLE USER BY USERID =====================
export const getUserById = async (req, res) => {
  try {
    const userid = Number(req.params.userid);

    const user = await User.findOne({
      userid,
      accountStatus: { $nin: ["deleted", "banned", "deactivated"] },
    })
      .select(OWNER_USER_SELECT)
      .lean();

    if (!user) return res.status(404).json({ message: "User not found" });

    const { status, body } = await buildProfileResponse(req.user?.id, user);
    res.status(status).json(body);
  } catch (err) {
    return serverError(res, "getUserById", err);
  }
};

// ===================== GET USER BY USERNAME =====================
export const getUserByUsername = async (req, res) => {
  try {
    const { username } = req.validatedData.params;

    const user = await User.findOne({
      username,
      accountStatus: { $nin: ["deleted", "banned", "deactivated"] },
    })
      .select(OWNER_USER_SELECT)
      .lean();

    if (!user) return res.status(404).json({ message: "User not found" });

    const { status, body } = await buildProfileResponse(req.user?.id, user);
    res.status(status).json(body);
  } catch (err) {
    return serverError(res, "getUserByUsername", err);
  }
};

// ===================== UPDATE USER =====================
export const updateUser = async (req, res) => {
  try {
    const { userid } = req.validatedData.params;
    const loggedInUserId = req.user.id;

    const user = await User.findOne({
      userid,
      accountStatus: { $nin: ["deleted"] },
    });

    if (!user) return res.status(404).json({ message: "User not found" });

    if (user._id.toString() !== loggedInUserId) {
      return res
        .status(403)
        .json({ message: "You can only edit your own profile" });
    }

    // password এখানে বদলানো যায় না, /auth/change-password ব্যবহার হবে
    const updateData = { ...req.validatedData.body };
    delete updateData.password;

    if (req.files) {
      if (req.files.profileImage) {
        updateData.profileImage = req.files.profileImage[0].path;
      }
      if (req.files.coverImage) {
        updateData.coverImage = req.files.coverImage[0].path;
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res
        .status(400)
        .json({ message: "No valid data provided to update" });
    }

    const updatedUser = await User.findByIdAndUpdate(
      user._id,
      { $set: updateData },
      { new: true },
    ).select(OWNER_USER_SELECT);

    res
      .status(200)
      .json({ message: "User updated successfully", user: updatedUser });
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.username) {
      return res.status(409).json({ message: "Username is already taken" });
    }
    return serverError(res, "updateUser", err, "Cannot update user");
  }
};

// ===================== SOFT DELETE USER =====================
export const deleteUser = async (req, res) => {
  try {
    const { userid } = req.validatedData.params;
    const loggedInUserId = req.user?.id;

    const user = await User.findOne({
      userid,
      accountStatus: { $nin: ["deleted"] },
    }).select("+password");

    if (!user) return res.status(404).json({ message: "User not found" });

    if (user._id.toString() !== loggedInUserId) {
      return res
        .status(403)
        .json({ message: "You can only delete your own account" });
    }

    const { password, confirmText } = req.validatedData.body;

    if (user.password) {
      if (!password) {
        return res.status(400).json({ message: "পাসওয়ার্ড দিন" });
      }
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(400).json({ message: "পাসওয়ার্ড ভুল হয়েছে" });
      }
    } else {
      if (!confirmText || confirmText !== user.username) {
        return res
          .status(400)
          .json({ message: "নিশ্চিত করতে আপনার username সঠিকভাবে লিখুন" });
      }
    }

    await User.findByIdAndUpdate(user._id, {
      $set: {
        accountStatus: "deleted",
        deletedAt: new Date(),
        deletedBy: user._id,
      },
      $unset: { pushToken: 1 },
      $push: {
        moderationHistory: {
          status: "deleted",
          changedBy: user._id,
          changedAt: new Date(),
          reason: "user_request",
        },
      },
    });

    await revokeAllSessions(user._id, "account_deleted");

    res.clearCookie("token", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      path: "/",
    });

    res.status(200).json({ message: "Account deleted successfully" });
  } catch (err) {
    return serverError(res, "deleteUser", err, "Cannot delete user");
  }
};

// POST /users/push-token
export const savePushToken = async (req, res) => {
  try {
    const { pushToken } = req.validatedData.body;
    await setSessionPushToken(req.user.id, req.user.sid, pushToken);
    return res.status(200).json({ message: "Push token saved" });
  } catch (err) {
    return serverError(res, "savePushToken", err);
  }
};

// DELETE /users/push-token
export const removePushToken = async (req, res) => {
  try {
    await clearSessionPushToken(req.user.id, req.user.sid);
    return res.status(200).json({ message: "Push token removed" });
  } catch (err) {
    return serverError(res, "removePushToken", err);
  }
};

// POST /users/accept-terms
export const acceptTerms = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      $set: {
        terms: {
          accepted: true,
          acceptedAt: new Date(),
          version: TERMS_VERSION,
        },
      },
    });

    return res.status(200).json({ message: "Terms accepted" });
  } catch (err) {
    return serverError(res, "acceptTerms", err);
  }
};
