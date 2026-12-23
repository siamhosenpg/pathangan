import jwt from "jsonwebtoken";
import User from "../models/usermodel.js";
import { ALLOWED_ORIGINS } from "../config/allowedOrigins.js";
import { findActiveSession, touchSession } from "../services/sessionService.js";

export const ACTIVE_ACCOUNT_STATUSES = ["active", "warned"];

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Bearer আগে, তারপর cookie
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

// CSRF সুরক্ষা: cookie দিয়ে লেখার request শুধু অনুমোদিত Origin থেকে
const isCrossSiteWrite = (req) => {
  if (SAFE_METHODS.has(req.method)) return false;
  const origin = req.headers.origin;
  if (!origin) return false;
  return !ALLOWED_ORIGINS.includes(origin);
};

// sid ছাড়া পুরনো token আর চলবে না
const verifyToken = (token) => {
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    return OBJECT_ID.test(String(decoded?.id)) &&
      OBJECT_ID.test(String(decoded?.sid))
      ? decoded
      : null;
  } catch {
    return null;
  }
};

const loadAuth = (decoded) =>
  Promise.all([
    User.findById(decoded.id)
      .select("accountStatus role username security.lastPasswordChange")
      .lean(),
    findActiveSession(decoded.sid, decoded.id),
  ]);

const issuedBeforePasswordChange = (decoded, account) => {
  const changedAt = account.security?.lastPasswordChange;
  if (!changedAt || !decoded.iat) return false;
  return decoded.iat < Math.floor(new Date(changedAt).getTime() / 1000);
};

const toRequestUser = (decoded, account) => ({
  id: String(decoded.id),
  sid: String(decoded.sid),
  role: account.role,
  username: account.username,
});

export async function protect(req, res, next) {
  const { token, fromCookie } = extractToken(req);
  if (!token) {
    return res.status(401).json({ message: "Not authorized, no token" });
  }
  if (fromCookie && isCrossSiteWrite(req)) {
    return res.status(403).json({ message: "Cross-site request blocked" });
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    return res.status(401).json({ message: "Invalid token" });
  }

  let account;
  let session;
  try {
    [account, session] = await loadAuth(decoded);
  } catch (err) {
    console.error("protect error:", err);
    return res.status(500).json({ message: "Server error" });
  }

  if (!account || account.accountStatus === "deleted") {
    return res.status(401).json({ message: "Account no longer exists" });
  }
  if (!ACTIVE_ACCOUNT_STATUSES.includes(account.accountStatus)) {
    return res.status(401).json({ message: "Your account is not active" });
  }
  if (!session || issuedBeforePasswordChange(decoded, account)) {
    return res
      .status(401)
      .json({ message: "Session expired, please log in again" });
  }

  touchSession(session, req);
  req.user = toRequestUser(decoded, account);
  next();
}

export async function optionalAuth(req, res, next) {
  req.user = null;

  const { token, fromCookie } = extractToken(req);
  if (!token) return next();
  if (fromCookie && isCrossSiteWrite(req)) return next();

  const decoded = verifyToken(token);
  if (!decoded) return next();

  try {
    const [account, session] = await loadAuth(decoded);
    if (
      session &&
      account &&
      ACTIVE_ACCOUNT_STATUSES.includes(account.accountStatus) &&
      !issuedBeforePasswordChange(decoded, account)
    ) {
      touchSession(session, req);
      req.user = toRequestUser(decoded, account);
    }
  } catch (err) {
    console.error("optionalAuth error:", err);
  }

  next();
}
