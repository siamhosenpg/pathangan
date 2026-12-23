import User from "../models/usermodel.js";

const MAX_CREATE_ATTEMPTS = 3;

// নামের অংশ + র‍্যান্ডম সংখ্যা, অন্য কারো সাথে না মিললে
const generateUniqueUsername = async (base) => {
  const clean =
    String(base || "")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, "")
      .slice(0, 40) || "user";

  for (let i = 0; i < 20; i++) {
    const candidate = `${clean}${Math.floor(10 + Math.random() * 9990)}`;
    if (!(await User.exists({ username: candidate }))) return candidate;
  }
  return `${clean}${Date.now()}`;
};

// Google-এর যাচাই করা প্রোফাইল থেকে user খোঁজা বা খোলা।
// ফেরত দেয়: user, অথবা null (ইমেইলের account অন্য কোনো Google পরিচয়ের সাথে যুক্ত থাকলে)
export const findOrCreateGoogleUser = async ({
  googleId,
  email,
  name,
  photo,
}) => {
  const emailLower = email.toLowerCase();

  // ১) এই Google পরিচয় আগে থেকেই কোনো account-এ যুক্ত থাকলে সেটাই
  //    (Google-এ ইমেইল বদলালেও একই account, দ্বিতীয় account খুলবে না)
  let user = await User.findOne({ googleId });
  if (user) {
    if (user.emailVerified !== true) {
      await User.updateOne(
        { _id: user._id },
        { $set: { emailVerified: true } },
      );
      user.emailVerified = true;
    }
    return user;
  }

  // ২) একই ইমেইলের account থাকলে googleId যুক্ত করা
  user = await User.findOne({ email: emailLower });
  if (user) {
    // account অন্য একজন Google-ব্যবহারকারীর সাথে যুক্ত: ঢুকতে দেওয়া হবে না
    if (user.googleId && user.googleId !== googleId) return null;

    if (!user.googleId) {
      // emailVerified === false মানে ভেরিফাই-না-হওয়া pending account। অন্য কেউ আগে থেকে
      // এই ইমেইলে পাসওয়ার্ড বসিয়ে রাখতে পারে। Google প্রমাণ করছে ইমেইলের মালিক এই ব্যক্তি,
      // তাই সেই পাসওয়ার্ড মুছে account শুধু Google-এর করে দেওয়া হয়।
      // (পুরনো user-দের field নেই, তারা ভেরিফাইড ধরা হয়, পাসওয়ার্ড থাকে)
      const isPending = user.emailVerified === false;

      const update = {
        $set: {
          googleId,
          emailVerified: true,
          provider: isPending
            ? "google"
            : user.provider === "local"
              ? "both"
              : "google",
        },
      };
      if (isPending) update.$unset = { password: 1 };
      if (!user.profileImage && photo) update.$set.profileImage = photo;

      await User.updateOne({ _id: user._id }, update);
      return User.findById(user._id);
    }

    if (user.emailVerified !== true) {
      await User.updateOne(
        { _id: user._id },
        { $set: { emailVerified: true } },
      );
      user.emailVerified = true;
    }
    return user;
  }

  // ৩) সম্পূর্ণ নতুন user
  const displayName = String(name || "").trim() || emailLower.split("@")[0];

  for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt++) {
    try {
      return await User.create({
        name: displayName,
        email: emailLower,
        username: await generateUniqueUsername(displayName),
        googleId,
        profileImage: photo || "",
        provider: "google",
        emailVerified: true,
      });
    } catch (err) {
      if (err.code !== 11000) throw err;

      // একসাথে দুটো request এসে অন্যটা আগে account খুলে ফেলেছে
      if (err.keyPattern?.email || err.keyPattern?.googleId) {
        return User.findOne({ $or: [{ googleId }, { email: emailLower }] });
      }
      // username / userid হঠাৎ মিলে গেছে (খুব বিরল): নতুন করে চেষ্টা
    }
  }

  throw new Error("Could not create Google user");
};
