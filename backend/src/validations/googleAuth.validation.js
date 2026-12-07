import { z } from "zod";

// POST /googleauth/google/mobile
export const googleMobileSchema = {
  body: z
    .object({
      accessToken: z
        .string({ error: "accessToken required" })
        .trim()
        .min(10, "accessToken required")
        .max(4096, "Invalid Google token"),
    })
    .strict(),
};
