import mongoose from "mongoose";
const { Schema } = mongoose;

const SessionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    deviceId: { type: String },
    deviceName: { type: String, default: "Unknown device" },
    platform: { type: String, default: "unknown" }, // android / ios / web
    os: { type: String, default: "" },
    browser: { type: String, default: "" },
    appVersion: { type: String, default: "" },
    ip: { type: String, default: "" },
    pushToken: { type: String },
    lastActiveAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
    purgeAt: { type: Date, required: true }, // এই সময়ে MongoDB নিজে মুছে দেবে
  },
  { timestamps: true },
);

SessionSchema.index({ user: 1, revokedAt: 1, lastActiveAt: -1 });
SessionSchema.index({ pushToken: 1 }, { sparse: true });
SessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.Session ||
  mongoose.model("Session", SessionSchema);
