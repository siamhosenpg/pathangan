import { z } from "zod";
import { idField, passwordSchema } from "./common.js";

export const sessionIdSchema = {
  params: z.object({ sessionId: idField("sessionId") }),
};

export const changePasswordSchema = {
  body: z
    .object({
      currentPassword: z
        .string({ error: "Current password is required" })
        .min(1, "Current password is required")
        .max(256, "Current password is too long"),
      newPassword: passwordSchema,
    })
    .strict(),
};
