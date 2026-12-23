import bcrypt from "bcryptjs";
import User from "../models/usermodel.js";
import {
  createSession,
  revokeSession,
  revokeAllSessions,
} from "../services/sessionService.js";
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

// ইমেইল না থাকলেও login-এ একটা bcrypt তুলনা চলে, যাতে সময় দেখে ইমেইল বোঝা না যায়
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const generateUniqueUsername = async (name) => {
  const baseUsername = name.toLowerCase().split(/\s+/).join("");

  while (true) {
    const number = Math.floor(10 + Math.random() * 9990);
    const username = `${baseUsername}${number}`;
    if (!(await User.exists({ username }))) return username;
  }
};

const MAX_CREATE_ATTEMPTS = 3;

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

// session বানিয়ে, cookie সেট করে সফল response পাঠায়
const sendAuthSuccess = async (res, user, message, status = 200) => {
  const token = await createSession(res.req, user);
  res.cookie("token", token, getCookieOptions());

  return res.status(status).json({
    token,
    user: buildUserPayload(user),
    message,
  });
};

// ===================== REGISTER =====================
export async function register(req, res) {
  try {
    const { name, email, password } = req.validatedData.body;

    const existing = await User.findOne({ email }).select("+password");

    // pending account (ভেরিফাই হয়নি) নতুন তথ্যে বদলে দেওয়া হয়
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

          if (err.keyPattern?.email) {
            return res.status(409).json({ message: "Email already in use" });
          }
          if (attempt === MAX_CREATE_ATTEMPTS) throw err;
        }
      }
    }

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

    return await sendAuthSuccess(res, user, "Email verified successfully");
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
    const { email, password } = req.validatedData.body;

    const user = await User.findOne({ email }).select("+password");

    const isMatch = await bcrypt.compare(
      password,
      user?.password || DUMMY_HASH,
    );

    if (!user || !user.password || !isMatch) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    if (!ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)) {
      return res.status(403).json({ message: getAccountBlockMessage(user) });
    }

    // ভেরিফাই না হলে 403, আর নতুন কোড পাঠানো হয়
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

    return await sendAuthSuccess(res, user, "Login successful");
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

    // সব ডিভাইস থেকে logout
    await revokeAllSessions(user._id, "password_reset");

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
    if (req.user) {
      await revokeSession(req.user.id, req.user.sid, "logout");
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
