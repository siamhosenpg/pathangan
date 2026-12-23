import "dotenv/config"; // সবার আগে থাকতে হবে, যাতে বাকি ফাইল .env-এর মান পায়
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { connectDB } from "./src/config/db.js";
import { startAccountPurgeJob } from "./src/jobs/purgeDeletedAccounts.js";
import { ALLOWED_ORIGINS } from "./src/config/allowedOrigins.js";

import passport from "./src/config/passport.js";

// রুট ইম্পোর্ট

import googleAuthRoutes from "./src/routes/googleAuthRoutes.js";
import authRoutes from "./src/routes/authRoutes.js";
import moderationRoutes from "./src/routes/otherroutes/moderationRoutes.js";
import postsRoute from "./src/routes/postsroute.js";
import questionRoutes from "./src/routes/post/questionRoute.js";
import courseRoutes from "./src/routes/post/courseRoutes.js";
import answerRoutes from "./src/routes/answer/answerRoutes.js";
import usersRoute from "./src/routes/usersroute.js";
import reactionRoutes from "./src/routes/reactionRoutes.js";
import commentRoutes from "./src/routes/commentRoutes.js";
import followroutes from "./src/routes/followRoutes.js";
import savedCollectionRoutes from "./src/routes/savesystem/savedCollectionroutes.js";
import savedItemRoutes from "./src/routes/savesystem/savedItemroutes.js";
import ratingRoutes from "./src/routes/rating/ratingRoutes.js";
import notificationRoutes from "./src/routes/notification/notificationroutes.js";
import searchRoutes from "./src/routes/otherroutes/searchRoute.js";
import videoPostRoutes from "./src/routes/post/videopostroute.js";
import discoverRoutes from "./src/routes/post/discoverRoute.js";
import peopleRoutes from "./src/routes/user/peopleRoutes.js";

import activityRoutes from "./src/routes/acativity/acativityRoutes.js";
import privateQuestionRoutes from "./src/routes/privateQuestionRoutes.js";
import privateAnswerRoutes from "./src/routes/answer/privateAnswer.js";
import { optionalAuth } from "./src/middleware/auth.js";
import blockRoutes from "./src/routes/blockRoutes.js";
import handoutRoutes from "./src/routes/handout/handoutRoutes.js";
import chapterRoutes from "./src/routes/handout/chapterRoutes.js";
import chapterRatingRoutes from "./src/routes/rating/chapterRatingRoutes.js";
import feedRoutes from "./src/routes/feed/feedRoutes.js";
import { startCategorizationRetryJob } from "./src/jobs/retryCategorization.js";

const app = express();
const port = process.env.PORT || 5000;

// ── ১. প্রক্সি ট্রাস্ট (Render/Vercel এর জন্য দরকার) ──
app.set("trust proxy", 1);

// query string-এ ?a[$ne]=x এর মতো nested object বানানো বন্ধ।
// এতে যেসব route-এ Zod বসেনি সেখানেও query দিয়ে MongoDB operator ঢোকানো যাবে না
app.set("query parser", "simple");

// ── ২. সিকিউরিটি হেডার ──
app.use(
  helmet({
    crossOriginResourcePolicy: false,
  }),
);

// ── ৩. CORS ──
app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      const err = new Error("Not allowed by CORS");
      err.status = 403;
      callback(err);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// ── ৪. বডি পার্সার ও কুকি — লিমিটারের আগে রাখতে হবে ──
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ── ৫. রেট লিমিটার ──

// সাধারণ সব রুটের জন্য — ১৫ মিনিটে ১৫০০ রিকোয়েস্ট (dev এ ১০০০০)
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "production" ? 1500 : 10000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
  // CORS preflight request গুলো গণনায় ধরবে না
  skip: (req) => req.method === "OPTIONS",
});

// শুধু login ও register এর জন্য — dev এ ১০০, production এ ১০
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "production" ? 10 : 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts, try again later." },
});

// Search খরচবহুল (ইনডেক্স ছাড়া regex খোঁজা), তাই আলাদা ও কড়া সীমা
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: process.env.NODE_ENV === "production" ? 60 : 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many searches, please slow down." },
});

// OTP-র রুটগুলোতে: কোড আন্দাজ করা ও ইমেইল স্প্যাম ঠেকাতে
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "production" ? 20 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts, please try again later." },
});

app.use(passport.initialize());
// সব রুটে generalLimiter গ্লোবালি লাগানো
app.use(generalLimiter);

// ── ৬. রুটস ──

// শুধু login ও register এ authLimiter — logout এ লাগবে না
// authLimiter আগে রেজিস্টার করতে হবে authRoutes এর আগে
app.use("/auth/login", authLimiter);
app.use("/auth/register", authLimiter);
app.use("/auth/verify-email", otpLimiter);
app.use("/auth/resend-verification", otpLimiter);
app.use("/auth/forgot-password", otpLimiter);
app.use("/auth/reset-password", otpLimiter);
app.use("/googleauth/google/mobile", authLimiter); // নতুন
app.use("/search", searchLimiter); // নতুন
app.use("/feed", feedRoutes);
// auth এর বাকি সব রুট স্বাভাবিকভাবে
app.use("/googleauth", googleAuthRoutes);
app.use("/auth", authRoutes);
app.use("/moderation", moderationRoutes);
app.use("/posts", postsRoute);
app.use("/users", usersRoute);
app.use("/answers", answerRoutes);
app.use("/reactions", reactionRoutes);
app.use("/comments", commentRoutes);
app.use("/questions", questionRoutes);
app.use("/courses", courseRoutes);
app.use("/follows", followroutes);
app.use("/saves/collections", savedCollectionRoutes);
app.use("/ratings", ratingRoutes);
app.use("/items", savedItemRoutes);
app.use("/notifications", notificationRoutes);
app.use("/search", searchRoutes);
app.use("/videos", videoPostRoutes);
app.use("/discovers", discoverRoutes);
app.use("/peoples", peopleRoutes);

app.use("/activities", activityRoutes);
app.use("/private-questions", privateQuestionRoutes);
app.use("/private-answers", privateAnswerRoutes);
app.use("/blocks", blockRoutes);
app.use("/handouts", handoutRoutes);
app.use("/chapters", chapterRoutes);
app.use("/chapter-ratings", chapterRatingRoutes);

// ── ৭. টেস্ট ও মিসেলেনিয়াস রুট ──

app.get("/", (req, res) => res.send("API is running..."));

// লগইন থাকলে user info, না থাকলে guest দেখাবে
app.get("/maybe", optionalAuth, (req, res) => {
  if (req.user)
    return res.json({ message: "Hello logged-in user", userId: req.user.id });
  return res.json({ message: "Hello guest" });
});

// ── ৮. ৪০৪ হ্যান্ডলার — সব রুটের একদম শেষে থাকবে ──
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// ── ৯. গ্লোবাল এরর হ্যান্ডলার ──
// ক্লায়েন্টের ভুল (4xx) হলে বার্তা দেখানো হবে, সার্ভারের ভুল (5xx) হলে production-এ
// শুধু সাধারণ বার্তা যাবে। আসল error server log-এ থাকবে
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  // খারাপ JSON / বেশি বড় body
  if (err.type === "entity.parse.failed") {
    return res
      .status(400)
      .json({ success: false, message: "Invalid JSON body" });
  }
  if (err.type === "entity.too.large") {
    return res
      .status(413)
      .json({ success: false, message: "Request body is too large" });
  }

  // multer: ফাইল বেশি বড় / বেশি সংখ্যক / অচেনা field (বার্তা নিরাপদ)
  const status =
    err.name === "MulterError" ? 400 : err.status || err.statusCode || 500;
  const isClientError = status >= 400 && status < 500;

  if (!isClientError) console.error("Server Error:", err.stack);

  res.status(status).json({
    success: false,
    message:
      isClientError || process.env.NODE_ENV !== "production"
        ? err.message
        : "Internal Server Error",
  });
});

// ── ১০. DB কানেক্ট করে সার্ভার চালু ──
(async () => {
  await connectDB();
  startAccountPurgeJob();
  startCategorizationRetryJob();
  app.listen(port, () => console.log(`Server running on port ${port}`));
})();
