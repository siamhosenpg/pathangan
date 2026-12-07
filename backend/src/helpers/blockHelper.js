import mongoose from "mongoose";
import Block from "../models/blockModel.js";
import User from "../models/usermodel.js";

// সঠিক ObjectId কিনা (24-অক্ষরের hex)।
// mongoose.Types.ObjectId.isValid যেকোনো 12-অক্ষরের string-কেও সঠিক ধরে, তাই নিজের চেক
const isObjectIdString = (id) => /^[0-9a-fA-F]{24}$/.test(String(id));

// ডিলিট হওয়া সব ইউজারের ID (permanent delete হয়ে গেলে এই তালিকা ছোটই থাকবে)
export const getDeletedUserIds = async () => {
  const users = await User.find({ accountStatus: "deleted" })
    .select("_id")
    .lean();
  return users.map((u) => u._id.toString());
};

// একজন ইউজার ডিলিট অবস্থায় আছে কি না
export const isUserDeleted = async (userId) => {
  if (!userId || !isObjectIdString(userId)) return false;
  const user = await User.findOne({ _id: userId, accountStatus: "deleted" })
    .select("_id")
    .lean();
  return !!user;
};

// লুকানোর মতো সব user ID:
// ডিলিট হওয়া ইউজার (login না থাকলেও) + আমি যাদের block করেছি + যারা আমাকে block করেছে
export const getBlockedUserIds = async (userId) => {
  // দুটো query একসাথে চলে (আগে একটার পর একটা চলত, প্রতিটা feed/list request-এ)
  const [deletedIds, blocks] = await Promise.all([
    getDeletedUserIds(),
    userId
      ? Block.find({ $or: [{ blocker: userId }, { blocked: userId }] })
          .select("blocker blocked")
          .lean()
      : Promise.resolve([]),
  ]);

  const ids = new Set(deletedIds);

  blocks.forEach((b) => {
    ids.add(b.blocker.toString());
    ids.add(b.blocked.toString());
  });

  // নিজের ID তালিকায় থাকবে না
  if (userId) ids.delete(userId.toString());

  return Array.from(ids).map((id) => new mongoose.Types.ObjectId(id));
};

// দুইজনের মধ্যে block সম্পর্ক কোন দিকে
export const getBlockRelation = async (me, other) => {
  if (!me || !other || me.toString() === other.toString()) {
    return { blockedByMe: false, blockedMe: false, any: false };
  }

  const blocks = await Block.find({
    $or: [
      { blocker: me, blocked: other },
      { blocker: other, blocked: me },
    ],
  })
    .select("blocker")
    .lean();

  const blockedByMe = blocks.some(
    (b) => b.blocker.toString() === me.toString(),
  );
  const blockedMe = blocks.some(
    (b) => b.blocker.toString() === other.toString(),
  );

  return { blockedByMe, blockedMe, any: blocks.length > 0 };
};
