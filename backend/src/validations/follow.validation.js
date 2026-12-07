import { z } from "zod";
import { idField, idCursorQuery } from "./common.js";

const userIdParam = z.object({ userId: idField("user id") });

// POST /follows/follow/:userId, DELETE /follows/unfollow/:userId,
// GET /follows/followers/count/:userId, GET /follows/following/count/:userId,
// GET /follows/is-following/:userId
export const userIdSchema = { params: userIdParam };

// GET /follows/followers/:userId?limit=20&cursor=<lastId>
// GET /follows/following/:userId?limit=20&cursor=<lastId>
// ডিফল্ট limit এখানে 20 (আগের মতো), সর্বোচ্চ 50
export const followListSchema = {
  params: userIdParam,
  query: idCursorQuery.extend({
    limit: z.coerce
      .number({ error: "Limit must be a number" })
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(50, "Limit cannot exceed 50")
      .default(20),
  }),
};
