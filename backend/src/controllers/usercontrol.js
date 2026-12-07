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

// আসল error server log-এ থাকবে, client-এ শুধু সাধারণ বার্তা যাবে
const serverError = (res, label, err, message = "Server error") => {
  console.error(`${label} error:`, err);
  return res.status(500).json({ message });
};

// ===================== প্রোফাইলের response বানানো (দুই function-ই এটা ব্যবহার করে) =====================
// মালিক হলে নিজের বাড়তি তথ্যসহ, অন্য কেউ হলে শুধু public field
const buildProfileResponse = async (myId, user) => {
  const isOwner = !!myId && myId.toString() === user._id.toString();

  if (myId && !isOwner) {
    const relation = await getBlockRelation(myId, user._id);

    // সে আমাকে block করেছে → 404 (block-এর তথ্য leak হবে না)
    if (relation.blockedMe) {
      return { status: 404, body: { message: "User not found" } };
    }

    // আমি তাকে block করেছি → শুধু minimal info, যাতে Unblock বাটন দেখানো যায়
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
    // getUsersSchema আগেই যাচাই করেছে: page >= 1, limit 1–50 (ডিফল্ট 10)
    const { page, limit } = req.validatedData.query;

    const blockedIds = await getBlockedUserIds(req.user?.id);

    const users = await User.find({
      accountStatus: { $nin: ["deleted", "banned", "deactivated"] },
      ...(blockedIds.length > 0 && { _id: { $nin: blockedIds } }),
    })
      .select(PUBLIC_USER_SELECT) // শুধু public field, ইমেইল/token ইত্যাদি নয়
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
// নোট: এই function এখন কোনো route-এ লাগানো নেই।
// route-এ লাগালে validate({ params: z.object({ userid: numericId }) }) যোগ করে
// req.validatedData.params.userid ব্যবহার করবেন।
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
    // validate middleware আগেই যাচাই + trim করে দিয়েছে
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
    const { userid } = req.validatedData.params; // schema আগেই number বানিয়ে দিয়েছে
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

    // .strict() থাকায় শুধু অনুমোদিত field-ই এখানে আসবে
    // work / educations আগেই JSON parse হয়ে array হয়ে গেছে
    const { password, ...updateData } = req.validatedData.body;

    // খালি string ("") এলে পাসওয়ার্ড বদলাবে না
    if (password) {
      const salt = await bcrypt.genSalt(10);
      updateData.password = await bcrypt.hash(password, salt);
    }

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
    ).select(OWNER_USER_SELECT); // moderationHistory, pushToken ইত্যাদি মালিকের কাছেও যাবে না

    res
      .status(200)
      .json({ message: "User updated successfully", user: updatedUser });
  } catch (err) {
    // username আগে থেকেই অন্য কেউ নিয়ে থাকলে (unique index)
    if (err.code === 11000 && err.keyPattern?.username) {
      return res.status(409).json({ message: "Username is already taken" });
    }
    return serverError(res, "updateUser", err, "Cannot update user");
  }
};

// ===================== SOFT DELETE USER (owner নিজে, পাসওয়ার্ড দিয়ে) =====================
// Body:
//   - পাসওয়ার্ড আছে এমন account → { password }
//   - শুধু Google দিয়ে খোলা account (পাসওয়ার্ড নেই) → { confirmText: "<নিজের username>" }
// নোট: ভুল পাসওয়ার্ডে 401 দেওয়া যাবে না, কারণ app 401 পেলে user কে logout করে দেয়
export const deleteUser = async (req, res) => {
  try {
    const { userid } = req.validatedData.params;
    const loggedInUserId = req.user?.id;

    const user = await User.findOne({
      userid,
      accountStatus: { $nin: ["deleted"] },
    }).select("+password");

    if (!user) return res.status(404).json({ message: "User not found" });

    // শুধু নিজের account delete করতে পারবে (admin ও অন্যের account পারবে না)
    if (user._id.toString() !== loggedInUserId) {
      return res
        .status(403)
        .json({ message: "You can only delete your own account" });
    }

    // ── পরিচয় নিশ্চিত করা ──
    // body-র format schema যাচাই করেছে; কোন field লাগবে তা account-এর ধরনের উপর নির্ভর করে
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
      // confirmText schema-তে আগেই trim হয়েছে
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
      $unset: { pushToken: 1 }, // ডিলিট account এ আর notification যাবে না
      $push: {
        moderationHistory: {
          status: "deleted",
          changedBy: user._id,
          changedAt: new Date(),
          reason: "user_request",
        },
      },
    });

    // web এর cookie থাকলে মুছে দাও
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

// POST /api/users/push-token
export const savePushToken = async (req, res) => {
  try {
    // Expo token-এর format schema (pushTokenSchema) আগেই যাচাই করেছে
    const { pushToken } = req.validatedData.body;

    // এই token অন্য কোনো user-এর কাছে থাকলে সরাও (account switch case)
    await User.updateMany(
      { pushToken, _id: { $ne: req.user.id } },
      { $unset: { pushToken: 1 } },
    );

    await User.findByIdAndUpdate(req.user.id, { pushToken });

    return res.status(200).json({ message: "Push token saved" });
  } catch (err) {
    return serverError(res, "savePushToken", err);
  }
};

// DELETE /api/users/push-token  (logout-er somoy)
export const removePushToken = async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, { $unset: { pushToken: 1 } });
    return res.status(200).json({ message: "Push token removed" });
  } catch (err) {
    return serverError(res, "removePushToken", err);
  }
};

// POST /api/users/accept-terms
export const acceptTerms = async (req, res) => {
  try {
    // agreed === true কিনা, তা acceptTermsSchema আগেই যাচাই করেছে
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
