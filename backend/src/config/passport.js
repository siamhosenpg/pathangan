import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import User from "../models/usermodel.js";
import { findOrCreateGoogleUser } from "../utils/googleUser.js";

const isTrue = (v) => v === true || v === "true";

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL,
    },
    async (_accessToken, _refreshToken, profile, done) => {
      try {
        const emailEntry = profile.emails?.[0];
        const email = emailEntry?.value;

        // Google যে ইমেইল যাচাই করেনি, তা দিয়ে কারো account-এ ঢোকা বা account খোলা যাবে না
        const verified =
          isTrue(emailEntry?.verified) || isTrue(profile._json?.email_verified);

        if (!email || !verified) {
          console.warn("Google login rejected: missing or unverified email");
          return done(null, false); // → failureRedirect
        }

        const user = await findOrCreateGoogleUser({
          googleId: profile.id,
          email,
          name: profile.displayName,
          photo: profile.photos?.[0]?.value,
        });

        // null: ইমেইলের account অন্য Google পরিচয়ের সাথে যুক্ত
        return done(null, user || false);
      } catch (err) {
        return done(err, null);
      }
    },
  ),
);

passport.serializeUser((user, done) => done(null, user._id));
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id).select("-password");
    done(null, user);
  } catch (err) {
    done(err, null);
  }
});

export default passport;
