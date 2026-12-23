import { z } from "zod";
import { emailSchema, passwordSchema } from "./common.js";

export const registerSchema = {
  body: z
    .object({
      name: z
        .string({ error: "নাম দিন" })
        .trim()
        .min(2, "নাম কমপক্ষে 2 অক্ষরের হতে হবে")
        .max(50, "নাম সর্বোচ্চ 50 অক্ষরের হতে পারবে"),
      email: emailSchema,
      password: passwordSchema,
      termsAccepted: z
        .boolean({ error: "অ্যাকাউন্ট খুলতে শর্তাবলীতে সম্মত হতে হবে" })
        .refine((v) => v === true, "অ্যাকাউন্ট খুলতে শর্তাবলীতে সম্মত হতে হবে"),
    })
    .strict(),
};

export const loginSchema = {
  body: z
    .object({
      email: emailSchema,
      // login-এ শক্তিশালী rule না, শুধু খালি কিনা দেখা হবে (পুরনো user-দের পাসওয়ার্ড আটকে যাবে না)।
      // উপরের সীমা শুধু অস্বাভাবিক বড় input আটকাতে
      password: z
        .string({ error: "পাসওয়ার্ড দিন" })
        .min(1, "পাসওয়ার্ড দিন")
        .max(256, "পাসওয়ার্ড অনেক বড়"),
    })
    .strict(),
};

// ৬ অঙ্কের কোড। string হিসেবেই পাঠাতে হবে (শুরুর 0 হারিয়ে না যায়)
const otpCode = z
  .string({ error: "Enter the 6-digit code" })
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code");

// POST /auth/verify-email
export const verifyEmailSchema = {
  body: z.object({ email: emailSchema, code: otpCode }).strict(),
};

// POST /auth/resend-verification
export const resendVerificationSchema = {
  body: z.object({ email: emailSchema }).strict(),
};

// POST /auth/forgot-password
export const forgotPasswordSchema = {
  body: z.object({ email: emailSchema }).strict(),
};

// POST /auth/reset-password
export const resetPasswordSchema = {
  body: z
    .object({
      email: emailSchema,
      code: otpCode,
      newPassword: passwordSchema,
    })
    .strict(),
};
