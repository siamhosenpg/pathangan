import jwt from "jsonwebtoken";
import User from "../models/usermodel.js";
import { ALLOWED_ORIGINS } from "../config/allowedOrigins.js";

// শুধু এই অবস্থার account API ব্যবহার করতে পারবে।
// authController-এর login-ও এই তালিকাই ব্যবহার করে, তাই দুই জায়গার নিয়ম আলাদা হবে না
export const ACTIVE_ACCOUNT_STATUSES = ["active", "warned"];

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// মোবাইল অ্যাপ Bearer token পাঠায়, web cookie পাঠায়।
// Bearer আগে চেক করা হচ্ছে, যাতে পুরনো user এর cookie থেকে গেলেও
// নতুন user এর Bearer token-ই কাজ করে।
// fromCookie: token কোথা থেকে এসেছে (CSRF সুরক্ষার জন্য জানা দরকার)
const extractToken = (req) => {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    return { token: auth.split(" ")[1], fromCookie: false };
  }
  if (req.cookies?.token) {
    return { token: req.cookies.token, fromCookie: true };
  }
  return { token: null, fromCookie: false };
};

// CSRF: cookie browser নিজে থেকেই পাঠায়, এমনকি অন্য কোনো সাইটের form থেকেও।
// তাই cookie দিয়ে লেখার (POST/PUT/PATCH/DELETE) request এলে Origin আমাদের
// অনুমোদিত সাইটের হতে হবে। Bearer token এই ঝুঁকির বাইরে, তাই অ্যাপে প্রভাব নেই।
// Origin header না থাকলে এটা browser-এর cross-site request না (curl, অ্যাপ ইত্যাদি)
const isCrossSiteWrite = (req) => {
  if (SAFE_METHODS.has(req.method)) return false;
  const origin = req.headers.origin;
  if (!origin) return false;
  return !ALLOWED_ORIGINS.includes(origin);
};

// token সঠিক হলে decoded ফেরত দেয়, নইলে null (কখনো throw করে না)
const verifyToken = (token) => {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"], // অন্য algorithm-এ বানানো token মানা হবে না
    });
    return OBJECT_ID.test(String(decoded?.id)) ? decoded : null;
  } catch {
    return null;
  }
};

// token ঠিক থাকলেও account-এর বর্তমান অবস্থা আর role সবসময় DB থেকে নেওয়া হয়।
// database সমস্যা হলে throw করে, caller সেটা আলাদাভাবে সামলায়
const loadAccount = (userId) =>
  User.findById(userId)
    .select("accountStatus role username security.lastPasswordChange")
    .lean();

// পাসওয়ার্ড রিসেটের আগে বানানো token কি না (রিসেটের পর পুরনো সব token অচল)
const issuedBeforePasswordChange = (decoded, account) => {
  const changedAt = account.security?.lastPasswordChange;
  if (!changedAt || !decoded.iat) return false;
  return decoded.iat < Math.floor(new Date(changedAt).getTime() / 1000);
};

const toRequestUser = (decoded, account) => ({
  id: String(decoded.id),
  role: account.role, // token-এর পুরনো role নয়, DB-র বর্তমান role
  username: account.username,
});

export async function protect(req, res, next) {
  const { token, fromCookie } = extractToken(req);
  if (!token) {
    return res.status(401).json({ message: "Not authorized, no token" });
  }

  // 403 দিচ্ছি, 401 নয়: অ্যাপ 401 পেলে user-কে logout করে দেয়
  if (fromCookie && isCrossSiteWrite(req)) {
    return res.status(403).json({ message: "Cross-site request blocked" });
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ message: "Invalid token" });
  }

  let account;
  try {
    account = await loadAccount(decoded.id);
  } catch (err) {
    // database সমস্যায় 401 দিলে অ্যাপ user-কে logout করে দিত, তাই এটা 500
    console.error("protect error:", err);
    return res.status(500).json({ message: "Server error" });
  }

  if (!account || account.accountStatus === "deleted") {
    return res.status(401).json({ message: "Account no longer exists" });
  }

  // banned / suspended / deactivated / under_review: পুরনো token দিয়েও ঢোকা যাবে না
  if (!ACTIVE_ACCOUNT_STATUSES.includes(account.accountStatus)) {
    return res.status(401).json({ message: "Your account is not active" });
  }

  // পাসওয়ার্ড রিসেট হয়ে গেছে: পুরনো session বাতিল, আবার login করতে হবে
  if (issuedBeforePasswordChange(decoded, account)) {
    return res
      .status(401)
      .json({ message: "Session expired, please log in again" });
  }

  req.user = toRequestUser(decoded, account);
  next();
}

export async function optionalAuth(req, res, next) {
  req.user = null;

  const { token, fromCookie } = extractToken(req);
  if (!token) return next();

  // অন্য সাইট থেকে আসা cookie-র লেখার request: guest হিসেবে ধরা হবে
  if (fromCookie && isCrossSiteWrite(req)) return next();

  const decoded = verifyToken(token);
  if (!decoded) return next();

  try {
    const account = await loadAccount(decoded.id);
    if (
      account &&
      ACTIVE_ACCOUNT_STATUSES.includes(account.accountStatus) &&
      !issuedBeforePasswordChange(decoded, account)
    ) {
      req.user = toRequestUser(decoded, account);
    }
  } catch (err) {
    // database সমস্যায় guest হিসেবেই চলবে (কম অধিকার, তাই নিরাপদ দিক)
    console.error("optionalAuth error:", err);
  }

  next();
}
