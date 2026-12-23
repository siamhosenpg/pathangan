import mongoose from "mongoose";
const { Schema } = mongoose;

export const OTP_PURPOSES = ["verify_email", "reset_password"];

// একটি ইমেইল + উদ্দেশ্যের জন্য একটাই document থাকে (নতুন কোড এলে আগেরটা বদলে যায়)
const OtpSchema = new Schema({
  email: { type: String, required: true, lowercase: true, trim: true },
  purpose: { type: String, enum: OTP_PURPOSES, required: true },

  // কোড নিজে রাখা হয় না, শুধু HMAC hash
  codeHash: { type: String, required: true },

  attempts: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true }, // কোডের মেয়াদ (১০ মিনিট)

  // ঘণ্টায় সর্বোচ্চ কতবার কোড চাওয়া যায়, তা গুনতে
  lastSentAt: { type: Date, required: true },
  sendCount: { type: Number, default: 1 },
  sendWindowStart: { type: Date, required: true },

  // MongoDB নিজে এই সময়ে document মুছে দেবে (গণনার window শেষ হলে)
  purgeAt: { type: Date, required: true },
});

OtpSchema.index({ email: 1, purpose: 1 }, { unique: true });
OtpSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

const Otp = mongoose.models.Otp || mongoose.model("Otp", OtpSchema);
export default Otp;
