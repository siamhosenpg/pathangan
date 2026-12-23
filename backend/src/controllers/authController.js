import bcrypt from "bcryptjs";
import User from "../models/usermodel.js";
import { generateToken } from "../utils/generateToken.js";
import { TERMS_VERSION, hasAcceptedLatestTerms } from "../config/terms.js";
import { getAccountBlockMessage } from "../utils/accountMessages.js";
import { ACTIVE_ACCOUNT_STATUSES } from "../middleware/auth.js";
import { OWNER_USER_SELECT } from "../helpers/serializer/userSerializer.js";
import {
  issueOtp,
  verifyOtp,
  OtpError,
  OTP_EXPIRES_IN_SECONDS,
  OTP_RESEND_AFTER_SECONDS,
} from "../services/otpService.js";

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: "/",
});

// ইমেইল না থাকলে / Google-only account হলেও login-এ একটা bcrypt তুলনা চলে,
// যাতে response-এর সময় দেখে ইমেইল আছে কিনা বোঝা না যায়
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

// একটা username: নামের অংশ + র‍্যান্ডম সংখ্যা, অন্য কারো সাথে না মিললে
const generateUniqueUsername = async (name) => {
  const baseUsername = name.toLowerCase().split(/\s+/).join("");

  while (true) {
    const number = Math.floor(10 + Math.random() * 9990);
    const username = `${baseUsername}${number}`;
    if (!(await User.exists({ username }))) return username;
  }
};

const MAX_CREATE_ATTEMPTS = 3;

// OtpError হলে সঠিক status সহ উত্তর দেয় (true ফেরত), নইলে false
const handleOtpError = (res, err) => {
  if (!(err instanceof OtpError)) return false;
  res.status(err.status).json({
    message: err.message,
    code: err.code,
    ...(err.retryAfter !== undefined && { retryAfter: err.retryAfter }),
    ...(err.attemptsLeft !== undefined && { attemptsLeft: err.attemptsLeft }),
  });
  return true;
};

const buildUserPayload = (user) => ({
  id: user._id,
  username: user.username || "",
  name: user.name,
  email: user.email,
  role: user.role,
  greenmarkVerified: user.greenmarkVerified || false,
  emailVerified: user.emailVerified === true,
  termsUpToDate: hasAcceptedLatestTerms(user),
});

// token বানিয়ে cookie সেট করে সফল response পাঠায় (login ও verify-email দুই জায়গায় একই)
const sendAuthSuccess = (res, user, message, status = 200) => {
  const token = generateToken({
    id: user._id,
    role: user.role,
    username: user.username,
    greenmarkVerified: user.greenmarkVerified || false,
  });

  res.cookie("token", token, getCookieOptions());

  return res.status(status).json({
    token,
    user: buildUserPayload(user),
    message,
  });
};

// ===================== REGISTER =====================
// এখন token দেওয়া হয় না। ইমেইলে ৬ অঙ্কের কোড যায়, /auth/verify-email-এ কোড দিলে তবেই login হয়
export async function register(req, res) {
  try {
    // registerSchema আগেই যাচাই করেছে:
    // name (trim), email (trim + lowercase), password (শক্তিশালী rule), termsAccepted === true
    const { name, email, password } = req.validatedData.body;

    const existing = await User.findOne({ email }).select("+password");

    // emailVerified === false মানে আগে কেউ register করেছিল কিন্তু ভেরিফাই করেনি (pending)।
    // পুরনো user-দের field-টাই নেই (undefined), তাই তারা pending নয়।
    // pending account নতুন তথ্যে বদলে দেওয়া হয়, যাতে কেউ অন্যের ইমেইল আটকে রাখতে না পারে
    const isPending =
      !!existing && existing.emailVerified === false && !existing.googleId;

    if (existing && !isPending) {
      return res.status(409).json({ message: "Email already in use" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(password, salt);

    const terms = {
      accepted: true,
      acceptedAt: new Date(),
      version: TERMS_VERSION,
    };

    if (isPending) {
      existing.name = name;
      existing.password = hashed;
      existing.terms = terms;
      await existing.save();
    } else {
      let user = null;

      for (
        let attempt = 1;
        attempt <= MAX_CREATE_ATTEMPTS && !user;
        attempt++
      ) {
        const username = await generateUniqueUsername(name);

        try {
          user = await User.create({
            username,
            name,
            email,
            password: hashed,
            emailVerified: false,
            terms,
          });
        } catch (err) {
          if (err.code !== 11000) throw err;

          // একই ইমেইলে একসাথে দুটো request এলে unique index দ্বিতীয়টা ঠেকায়
          if (err.keyPattern?.email) {
            return res.status(409).json({ message: "Email already in use" });
          }

          // username বা userid হঠাৎ মিলে গেছে (খুব বিরল): নতুন করে চেষ্টা
          if (attempt === MAX_CREATE_ATTEMPTS) throw err;
        }
      }
    }

    // কোড পাঠানো। এইমাত্র কোড গেছে (cooldown) হলে আবার পাঠানো হবে না, তবুও সফল ধরা হবে
    let resendAfterSeconds = OTP_RESEND_AFTER_SECONDS;
    try {
      await issueOtp(email, "verify_email");
    } catch (err) {
      if (err instanceof OtpError && err.code === "OTP_COOLDOWN") {
        resendAfterSeconds = err.retryAfter;
      } else {
        throw err;
      }
    }

    return res.status(201).json({
      message: "Verification code sent to your email",
      requiresVerification: true,
      email,
      expiresInSeconds: OTP_EXPIRES_IN_SECONDS,
      resendAfterSeconds,
    });
  } catch (err) {
    if (handleOtpError(res, err)) return;
    console.error("Register error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== VERIFY EMAIL =====================
export async function verifyEmail(req, res) {
  try {
    const { email, code } = req.validatedData.body;

    await verifyOtp(email, "verify_email", code);

    const user = await User.findOneAndUpdate(
      { email, emailVerified: { $ne: true } },
      { $set: { emailVerified: true } },
      { new: true },
    );

    if (!user) {
      return res
        .status(400)
        .json({ message: "Invalid or expired code", code: "OTP_INVALID" });
    }

    if (!ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)) {
      return res.status(403).json({ message: getAccountBlockMessage(user) });
    }

    return sendAuthSuccess(res, user, "Email verified successfully");
  } catch (err) {
    if (handleOtpError(res, err)) return;
    console.error("Verify email error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== RESEND VERIFICATION CODE =====================
export async function resendVerification(req, res) {
  try {
    const { email } = req.validatedData.body;

    const user = await User.findOne({ email }).select(
      "emailVerified accountStatus",
    );

    // ইমেইল আছে কিনা বোঝা যাবে না, তাই যোগ্য না হলেও একই উত্তর
    if (
      user &&
      user.emailVerified !== true &&
      ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)
    ) {
      await issueOtp(email, "verify_email");
    }

    return res.status(200).json({
      message: "If this email needs verification, a new code has been sent",
      expiresInSeconds: OTP_EXPIRES_IN_SECONDS,
      resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
    });
  } catch (err) {
    if (handleOtpError(res, err)) return;
    console.error("Resend verification error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== LOGIN =====================
export async function login(req, res) {
  try {
    // loginSchema আগেই যাচাই করেছে: email (trim + lowercase), password খালি নয়
    const { email, password } = req.validatedData.body;

    const user = await User.findOne({ email }).select("+password");

    // user না থাকলে বা শুধু Google দিয়ে খোলা account হলে (password থাকে না)
    // dummy hash-এর সাথে তুলনা হয়, তাই তিন ক্ষেত্রেই সময় প্রায় এক
    const isMatch = await bcrypt.compare(
      password,
      user?.password || DUMMY_HASH,
    );

    if (!user || !user.password || !isMatch) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    // deleted / suspended / banned হলে login block
    // (পাসওয়ার্ড মিললে তবেই বার্তা দেখানো হয়, তাই অন্যের account এর অবস্থা জানা যাবে না)
    if (!ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)) {
      return res.status(403).json({ message: getAccountBlockMessage(user) });
    }

    // ইমেইল ভেরিফাই না হলে ঢুকতে দেওয়া হবে না। 401 নয়, 403 (অ্যাপ 401 পেলে logout করে দেয়)।
    // সাথে সাথে নতুন কোড পাঠানো হয়, যাতে অ্যাপ সরাসরি কোড দেওয়ার স্ক্রিনে যেতে পারে
    if (user.emailVerified !== true) {
      let resendAfterSeconds = OTP_RESEND_AFTER_SECONDS;
      try {
        await issueOtp(user.email, "verify_email");
      } catch (err) {
        if (err instanceof OtpError && err.retryAfter) {
          resendAfterSeconds = err.retryAfter;
        } else {
          console.error("Login: could not send verification code:", err);
        }
      }

      return res.status(403).json({
        message: "Please verify your email to continue",
        code: "EMAIL_NOT_VERIFIED",
        email: user.email,
        expiresInSeconds: OTP_EXPIRES_IN_SECONDS,
        resendAfterSeconds,
      });
    }

    return sendAuthSuccess(res, user, "Login successful");
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== FORGOT PASSWORD =====================
export async function forgotPassword(req, res) {
  try {
    const { email } = req.validatedData.body;

    const user = await User.findOne({ email }).select(
      "+password accountStatus",
    );

    // ইমেইল আছে কিনা বোঝা যাবে না, তাই সবসময় একই উত্তর।
    // শুধু পাসওয়ার্ডওয়ালা active account-এ কোড যায় (Google-only account-এ নয়)
    if (
      user &&
      user.password &&
      ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)
    ) {
      try {
        await issueOtp(email, "reset_password");
      } catch (err) {
        if (!(err instanceof OtpError)) throw err;
        console.warn(`Forgot password: ${err.code}`);
      }
    }

    return res.status(200).json({
      message:
        "If an account exists for this email, a reset code has been sent",
      expiresInSeconds: OTP_EXPIRES_IN_SECONDS,
      resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
    });
  } catch (err) {
    console.error("Forgot password error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== RESET PASSWORD =====================
export async function resetPassword(req, res) {
  try {
    const { email, code, newPassword } = req.validatedData.body;

    await verifyOtp(email, "reset_password", code);

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(newPassword, salt);

    // কোড মেলা মানে ইমেইলের মালিকই করছে, তাই emailVerified-ও true হয়ে যায়।
    // lastPasswordChange বসলে এর আগের সব token অচল হয়ে যায় (middleware/auth.js)
    const user = await User.findOneAndUpdate(
      { email, accountStatus: { $in: ACTIVE_ACCOUNT_STATUSES } },
      {
        $set: {
          password: hashed,
          emailVerified: true,
          "security.lastPasswordChange": new Date(),
        },
      },
    );

    if (!user) {
      return res
        .status(400)
        .json({ message: "Invalid or expired code", code: "OTP_INVALID" });
    }

    return res.status(200).json({
      message:
        "Password reset successful. Please log in with your new password",
    });
  } catch (err) {
    if (handleOtpError(res, err)) return;
    console.error("Reset password error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== GET CURRENT USER =====================
export async function getMe(req, res) {
  try {
    // শুধু মালিকের জন্য অনুমোদিত field (pushToken, googleId, moderationHistory, security ইত্যাদি নয়)
    const user = await User.findOne({
      _id: req.user.id,
      accountStatus: { $nin: ["deleted"] },
    }).select(OWNER_USER_SELECT);

    if (!user) return res.status(404).json({ message: "User not found" });

    const userObj = user.toObject();
    userObj.termsUpToDate = hasAcceptedLatestTerms(user);

    return res.status(200).json({ user: userObj });
  } catch (err) {
    console.error("getMe error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}

// ===================== LOGOUT =====================
export async function logout(req, res) {
  try {
    if (req.user?.id) {
      await User.findByIdAndUpdate(req.user.id, { $unset: { pushToken: 1 } });
    }
    res.cookie("token", "", {
      ...getCookieOptions(),
      expires: new Date(0),
      maxAge: undefined,
    });
    return res.status(200).json({ message: "Logout successful" });
  } catch (err) {
    console.error("Logout error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}
