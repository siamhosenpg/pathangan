import { z } from "zod";
import { idField } from "./common.js";

// PUT /feed/interests   body: { categories: ["cricket", "poetry", ...] }
// কয়টা বিষয় বাছা যাবে (FEED_CONFIG.onboardingMaxSelected) আর অচেনা বিষয় বাদ দেওয়া controller করে
export const setInterestsSchema = {
  body: z
    .object({
      categories: z
        .array(
          z
            .string({ error: "categories must be a list of text values" })
            .trim()
            .max(50, "Category name is too long"),
          { error: "categories must be a list" },
        )
        .max(50, "Too many categories"),
    })
    .strict(),
};

// POST /feed/not-interested   body: { postId }
export const notInterestedSchema = {
  body: z.object({ postId: idField("postId") }).strict(),
};
