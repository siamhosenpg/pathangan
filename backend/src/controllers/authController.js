import bcrypt from "bcryptjs";
import User from "../models/usermodel.js";
import { generateToken } from "../utils/generateToken.js";
import { TERMS_VERSION, hasAcceptedLatestTerms } from "../config/terms.js";
import { getAccountBlockMessage } from "../utils/accountMessages.js";
import { ACTIVE_ACCOUNT_STATUSES } from "../middleware/auth.js";
import { OWNER_USER_SELECT } from "../helpers/serializer/userSerializer.js";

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

// ===================== REGISTER =====================
export async function register(req, res) {
  try {
    // registerSchema আগেই যাচাই করেছে:
    // name (trim), email (trim + lowercase), password (শক্তিশালী rule), termsAccepted === true
    const { name, email, password } = req.validatedData.body;

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(409).json({ message: "Email already in use" });
    }

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(password, salt);

    let user = null;

    for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS && !user; attempt++) {
      const username = await generateUniqueUsername(name);

      try {
        user = await User.create({
          username,
          name,
          email,
          password: hashed,
          terms: {
            accepted: true,
            acceptedAt: new Date(),
            version: TERMS_VERSION,
          },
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

    const token = generateToken({
      id: user._id,
      role: user.role,
      username: user.username,
      greenmarkVerified: user.greenmarkVerified || false,
    });

    res.cookie("token", token, getCookieOptions());

    return res.status(201).json({
      token,
      user: {
        id: user._id,
        username: user.username,
        name: user.name,
        email: user.email,
        role: user.role,
        greenmarkVerified: user.greenmarkVerified || false,
        termsUpToDate: hasAcceptedLatestTerms(user),
      },
      message: "Registration successful",
    });
  } catch (err) {
    console.error("Register error:", err);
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

    // role সহ token তৈরি
    const token = generateToken({
      id: user._id,
      role: user.role,
      username: user.username,
      greenmarkVerified: user.greenmarkVerified || false,
    });

    res.cookie("token", token, getCookieOptions());

    return res.status(200).json({
      token,
      user: {
        id: user._id,
        username: user.username || "",
        name: user.name,
        email: user.email,
        role: user.role,
        greenmarkVerified: user.greenmarkVerified || false,
        termsUpToDate: hasAcceptedLatestTerms(user),
      },
      message: "Login successful",
    });
  } catch (err) {
    console.error("Login error:", err);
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
