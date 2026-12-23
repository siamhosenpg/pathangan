import mongoose from "mongoose";
const { Schema } = mongoose;

// =============================
// 🔹 Sub-schemas (nested parts)
// =============================

// Login history schema
const LoginHistorySchema = new Schema(
  {
    ip: String,
    device: String,
    location: String,
    loginAt: Date,
  },
  { _id: false },
);

// Notifications & Privacy inside settings
const SettingsSchema = new Schema(
  {
    theme: { type: String, default: "light" },
    language: { type: String, default: "en" },
    notifications: {
      likes: { type: Boolean, default: true },
      comments: { type: Boolean, default: true },
      follows: { type: Boolean, default: true },
      mentions: { type: Boolean, default: true },
      messages: { type: Boolean, default: true },
    },
    privacy: {
      showEmail: { type: Boolean, default: false },
      showPhone: { type: Boolean, default: false },
      allowTagging: { type: Boolean, default: true },
      allowMessagesFrom: {
        type: String,
        enum: ["everyone", "followers", "none"],
        default: "followers",
      },
    },
  },
  { _id: false },
);

// Security schema
const SecuritySchema = new Schema(
  {
    twoFactorAuth: { type: Boolean, default: false },
    lastPasswordChange: { type: Date },
    loginHistory: [LoginHistorySchema],
  },
  { _id: false },
);

// =============================
// 🔹 Main User Schema
// =============================
const UserSchema = new Schema(
  {
    userid: { type: Number, unique: true },

    username: { type: String, required: true, unique: true, trim: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    googleId: { type: String, default: null },
    provider: {
      type: String,
      enum: ["local", "google", "both"],
      default: "local",
    },

    // ইচ্ছা করে default দেওয়া হয়নি: পুরনো user-দের field-টাই নেই (undefined),
    // নতুন register-এ false, ভেরিফাই বা Google হলে true
    emailVerified: { type: Boolean },

    password: {
      type: String,
      required: function () {
        return this.provider === "local" || this.provider === "both";
      },
      select: false,
    },

    profileImage: { type: String },
    coverImage: { type: String },
    bio: {
      type: String,
      trim: true,
      maxlength: [300, "Bio সর্বোচ্চ 300 অক্ষরের হতে পারবে"],
    },
    work: [
      {
        industry: { type: String, trim: true },
        position: { type: String, trim: true },
        duration: { type: String, trim: true },
        status: {
          type: String,
          enum: ["running", "closed"],
          default: "running",
        },
      },
    ],
    educations: [
      {
        institution: { type: String, trim: true },
        degree: { type: String, trim: true },
        duration: { type: String, trim: true },
        status: {
          type: String,
          enum: ["running", "completed"],
          default: "completed",
        },
      },
    ],
    aboutText: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    gender: {
      type: String,
      enum: {
        values: ["male", "female", "other"],
        message: "Gender must be male, female, or other",
      },
      default: "male",
    },
    dateOfBirth: { type: Date },
    location: { type: String, trim: true },
    website: { type: String, trim: true },
    phone: { type: String, trim: true },

    accountType: {
      type: String,
      enum: ["public", "private"],
      default: "public",
    },
    verified: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["active", "suspended", "banned"],
      default: "active",
    },
    role: { type: String, enum: ["user", "admin"], default: "user" },

    settings: { type: SettingsSchema, default: {} },
    security: { type: SecuritySchema, default: {} },

    preferences: {
      contentVisibility: {
        type: String,
        enum: ["everyone", "friends_only", "private"],
        default: "everyone",
      },
      autoPlayVideos: { type: Boolean, default: true },
    },

    badges: [{ type: String }],
    greenmarkVerified: { type: Boolean, default: false },

    activityStats: {
      totalRating: { type: Number, default: 0 },
      averageRating: { type: Number, default: 0 },
      totalPosts: { type: Number, default: 0 },
      totalLikesGiven: { type: Number, default: 0 },
      totalLikesReceived: { type: Number, default: 0 },
      totalComments: { type: Number, default: 0 },
      totalFollowers: { type: Number, default: 0 },
      totalFollowing: { type: Number, default: 0 },
    },

    // ===================== MODERATION =====================
    accountStatus: {
      type: String,
      enum: [
        "active",
        "warned",
        "suspended",
        "banned",
        "deactivated",
        "deleted",
        "under_review",
      ],
      default: "active",
      index: true,
    },
    moderationHistory: [
      {
        status: { type: String },
        changedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        changedAt: { type: Date, default: Date.now },
        reason: { type: String, trim: true, default: null },
        note: { type: String, trim: true, default: null },
      },
    ],
    suspension: {
      reason: { type: String, default: null },
      suspendedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      suspendedAt: { type: Date, default: null },
      expiresAt: { type: Date, default: null },
    },
    warning: {
      count: { type: Number, default: 0 },
      lastWarnedAt: { type: Date, default: null },
      lastReason: { type: String, default: null },
    },
    reportCount: { type: Number, default: 0 },
    deletedAt: { type: Date, default: null },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // ===================== TERMS & CONDITIONS =====================
    terms: {
      accepted: { type: Boolean, default: false },
      acceptedAt: { type: Date, default: null },
      version: { type: String, default: null },
    },

    // UserSchema তে নতুন field
    pushToken: { type: String, default: null },

    joinedAt: { type: Date, default: Date.now },
    lastActive: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
  },
);

// Indexes
UserSchema.index({
  name: "text",
  username: "text",
  email: "text",
});
UserSchema.index({ "settings.language": 1 });

// =============================
// 🔥 Auto User ID Generator
// =============================
// random 7 অঙ্কের ID। অন্য কারো সাথে মিলে গেলে আবার বানানো হয়
// (আগে মিল দেখা হতো না, তাই user বাড়লে Register হঠাৎ 500 দিত)
UserSchema.pre("save", async function () {
  if (this.userid) return;

  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = Math.floor(1000000 + Math.random() * 9000000);
    const taken = await this.constructor.exists({ userid: candidate });
    if (!taken) {
      this.userid = candidate;
      return;
    }
  }

  throw new Error("Could not generate a unique user id");
});

// =============================
// 🔥 Model Export
// =============================
const User = mongoose.models.User || mongoose.model("User", UserSchema);
export default User;
