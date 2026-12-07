import { z } from "zod";
import { blankToUndefined, idField } from "./common.js";

// GET /search/search?q=&type=&limit=&cursor=
export const searchSchema = {
  query: z.object({
    q: z
      .string({ error: "Search query is required" })
      .trim()
      .min(1, "Search query is required")
      .transform((s) => s.slice(0, 100)), // আগের মতো: 100 অক্ষরের বেশি হলে কেটে নেওয়া
    type: blankToUndefined(
      z
        .enum(["all", "users", "posts", "handouts"], {
          error: "Invalid search type",
        })
        .default("all"),
    ),
    limit: blankToUndefined(
      z.coerce
        .number({ error: "Limit must be a number" })
        .int("Limit must be a whole number")
        .min(1, "Limit must be at least 1")
        .max(30, "Limit cannot exceed 30")
        .default(15),
    ),
    cursor: blankToUndefined(idField("cursor").optional()),
  }),
};
