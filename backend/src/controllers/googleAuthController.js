import { createSession } from "../services/sessionService.js";
import { getAccountBlockMessage } from "../utils/accountMessages.js";
import { hasAcceptedLatestTerms } from "../config/terms.js";
import { ACTIVE_ACCOUNT_STATUSES } from "../middleware/auth.js";
import { findOrCreateGoogleUser } from "../utils/googleUser.js";

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: "/",
});

const allowedClientIds = () =>
  (process.env.GOOGLE_MOBILE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

const fetchGoogleJson = async (url, options = {}) => {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  return r.json();
};

// ── Web: Google redirect callback ──
export async function googleCallback(req, res) {
  try {
    const user = req.user;

    if (!user) {
      return res.redirect(
        `${process.env.CLIENT_URL}/login?error=google_auth_failed`,
      );
    }

    if (!ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)) {
      return res.redirect(
        `${process.env.CLIENT_URL}/login?error=account_${user.accountStatus}`,
      );
    }

    const token = await createSession(req, user);
    res.cookie("token", token, getCookieOptions());

    return res.redirect(
      `${process.env.CLIENT_URL}/google/success?token=${token}`,
    );
  } catch (err) {
    console.error("Google callback error:", err);
    return res.redirect(`${process.env.CLIENT_URL}/login?error=server_error`);
  }
}

// ── Mobile: Expo ──
export async function googleMobileAuth(req, res) {
  try {
    const { accessToken } = req.validatedData.body;

    const clientIds = allowedClientIds();
    if (clientIds.length === 0) {
      console.error(
        "GOOGLE_MOBILE_CLIENT_IDS / GOOGLE_CLIENT_ID সেট করা নেই, Google mobile login বন্ধ",
      );
      return res.status(500).json({ message: "Server error" });
    }

    const info = await fetchGoogleJson(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`,
    );

    if (!info) {
      return res.status(401).json({ message: "Invalid Google token" });
    }

    if (!clientIds.includes(info.aud) && !clientIds.includes(info.azp)) {
      console.warn(`Rejected Google token (aud: ${info.aud})`);
      return res.status(401).json({ message: "Invalid Google token" });
    }

    const g = await fetchGoogleJson(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );

    if (!g || g.sub !== info.sub) {
      return res.status(401).json({ message: "Invalid Google token" });
    }

    if (g.email_verified !== true && g.email_verified !== "true") {
      return res.status(401).json({ message: "Google email not verified" });
    }

    if (!g.sub || !g.email) {
      return res.status(400).json({ message: "Invalid Google profile" });
    }

    const user = await findOrCreateGoogleUser({
      googleId: g.sub,
      email: g.email,
      name: g.name,
      photo: g.picture,
    });

    if (!user) {
      return res
        .status(403)
        .json({ message: "This Google account cannot be used to sign in" });
    }

    if (!ACTIVE_ACCOUNT_STATUSES.includes(user.accountStatus)) {
      return res.status(403).json({ message: getAccountBlockMessage(user) });
    }

    const token = await createSession(req, user);
    res.cookie("token", token, getCookieOptions());

    return res.status(200).json({
      token,
      user: {
        id: user._id,
        username: user.username,
        name: user.name,
        email: user.email,
        role: user.role,
        profileImage: user.profileImage,
        greenmarkVerified: user.greenmarkVerified || false,
        provider: user.provider,
        termsUpToDate: hasAcceptedLatestTerms(user),
      },
      message: "Google login successful",
    });
  } catch (err) {
    console.error("Google mobile auth error:", err);
    return res.status(500).json({ message: "Server error" });
  }
}
