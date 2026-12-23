import crypto from "crypto";
import Otp from "../models/otpmodel.js";
import { sendMail } from "../utils/mailer.js";
import { JWT_SECRET } from "../config/config.js";

const CODE_TTL_MS = 10 * 60 * 1000; // কোডের মেয়াদ ১০ মিনিট
const RESEND_COOLDOWN_MS = 60 * 1000; // নতুন কোড চাইতে ৬০ সেকেন্ড অপেক্ষা
const MAX_ATTEMPTS = 5; // একটা কোডে সর্বোচ্চ ৫ বার ভুল
const MAX_SENDS_PER_HOUR = 5; // ঘণ্টায় সর্বোচ্চ ৫টা কোড
const HOUR_MS = 60 * 60 * 1000;

export const OTP_EXPIRES_IN_SECONDS = CODE_TTL_MS / 1000;
export const OTP_RESEND_AFTER_SECONDS = RESEND_COOLDOWN_MS / 1000;

export class OtpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

const hashCode = (email, purpose, code) =>
  crypto
    .createHmac("sha256", process.env.OTP_SECRET || JWT_SECRET)
    .update(`${email}:${purpose}:${code}`)
    .digest("hex");

const safeEqual = (a, b) => {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

const buildOtpEmail = (code, purpose) => {
  const app = process.env.APP_NAME || "Our App";
  const minutes = CODE_TTL_MS / 60000;
  const isReset = purpose === "reset_password";

  const subject = isReset
    ? `${app}: password reset code`
    : `${app}: email verification code`;
  const intro = isReset
    ? "Use this code to reset your password."
    : "Use this code to verify your email address.";
  const introBn = isReset
    ? "পাসওয়ার্ড রিসেট করতে এই কোড ব্যবহার করুন।"
    : "ইমেইল ভেরিফাই করতে এই কোড ব্যবহার করুন।";
  const note = `This code expires in ${minutes} minutes. If you didn't request it, ignore this email. Never share this code with anyone.`;
  const noteBn = `কোডটি ${minutes} মিনিট পর্যন্ত বৈধ। আপনি অনুরোধ না করলে এই ইমেইল উপেক্ষা করুন। কারো সাথে কোড শেয়ার করবেন না।`;

  const text = `${intro}\n${introBn}\n\nCode: ${code}\n\n${note}\n${noteBn}`;
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px">
    <h2 style="margin:0 0 12px">${esc(app)}</h2>
    <p>${esc(intro)}<br>${esc(introBn)}</p>
    <p style="font-size:32px;letter-spacing:8px;font-weight:bold;margin:24px 0">${code}</p>
    <p style="color:#555;font-size:13px">${esc(note)}<br>${esc(noteBn)}</p>
  </div>`;

  return { subject, text, html };
};

// ── কোড বানিয়ে ইমেইলে পাঠানো ──
export async function issueOtp(email, purpose) {
  const now = Date.now();
  const existing = await Otp.findOne({ email, purpose }).lean();

  let sendCount = 1;
  let windowStart = new Date(now);

  if (existing) {
    const wait = existing.lastSentAt.getTime() + RESEND_COOLDOWN_MS - now;
    if (wait > 0) {
      const retryAfter = Math.ceil(wait / 1000);
      throw new OtpError(
        429,
        "OTP_COOLDOWN",
        `Please wait ${retryAfter} seconds before requesting a new code`,
        { retryAfter },
      );
    }

    if (now - existing.sendWindowStart.getTime() < HOUR_MS) {
      if (existing.sendCount >= MAX_SENDS_PER_HOUR) {
        const retryAfter = Math.ceil(
          (existing.sendWindowStart.getTime() + HOUR_MS - now) / 1000,
        );
        throw new OtpError(
          429,
          "OTP_LIMIT",
          "Too many codes requested. Please try again later",
          { retryAfter },
        );
      }
      sendCount = existing.sendCount + 1;
      windowStart = existing.sendWindowStart;
    }
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

  try {
    await Otp.findOneAndUpdate(
      { email, purpose },
      {
        $set: {
          codeHash: hashCode(email, purpose, code),
          attempts: 0,
          expiresAt: new Date(now + CODE_TTL_MS),
          lastSentAt: new Date(now),
          sendCount,
          sendWindowStart: windowStart,
          purgeAt: new Date(windowStart.getTime() + HOUR_MS),
        },
      },
      { upsert: true },
    );
  } catch (err) {
    // একসাথে দুটো request এসে একই document বানাতে গেলে
    if (err.code === 11000) {
      throw new OtpError(
        429,
        "OTP_COOLDOWN",
        "A code was just sent. Please wait a moment",
        { retryAfter: OTP_RESEND_AFTER_SECONDS },
      );
    }
    throw err;
  }

  try {
    await sendMail({ to: email, ...buildOtpEmail(code, purpose) });
  } catch (err) {
    console.error("OTP email failed:", err.message);
    await Otp.deleteOne({ email, purpose });
    throw new OtpError(
      503,
      "EMAIL_SEND_FAILED",
      "Could not send the email. Please try again shortly",
    );
  }

  return {
    expiresInSeconds: OTP_EXPIRES_IN_SECONDS,
    resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
  };
}

// ── কোড মেলানো। সফল হলে কিছু ফেরত দেয় না, ব্যর্থ হলে OtpError ছোড়ে ──
export async function verifyOtp(email, purpose, code) {
  const doc = await Otp.findOne({ email, purpose });

  if (!doc || doc.expiresAt.getTime() <= Date.now()) {
    throw new OtpError(400, "OTP_INVALID", "Invalid or expired code");
  }

  // ভুল চেষ্টা atomic ভাবে গোনা হয়, তাই একসাথে অনেক request পাঠিয়েও সীমা পার করা যায় না।
  // সীমা শেষ হলে document মোছা হয় না, শুধু নতুন কোড না আনা পর্যন্ত লক থাকে
  const updated = await Otp.findOneAndUpdate(
    { _id: doc._id, attempts: { $lt: MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { new: true },
  );

  if (!updated) {
    throw new OtpError(
      429,
      "OTP_TOO_MANY_ATTEMPTS",
      "Too many wrong attempts. Please request a new code",
    );
  }

  if (!safeEqual(updated.codeHash, hashCode(email, purpose, code))) {
    throw new OtpError(400, "OTP_INCORRECT", "Incorrect code", {
      attemptsLeft: MAX_ATTEMPTS - updated.attempts,
    });
  }

  await Otp.deleteOne({ _id: doc._id });
}
