import { z } from "zod";
import { idField, idCursorQuery } from "./common.js";

// POST /blocks/:userId, DELETE /blocks/:userId, GET /blocks/status/:userId
export const blockUserIdSchema = {
  params: z.object({ userId: idField("user id") }),
};

// GET /blocks?limit=20&cursor=<lastId>
// ডিফল্ট limit 20 (আগের মতো), সর্বোচ্চ 50
export const getBlockedUsersSchema = {
  query: idCursorQuery.extend({
    limit: z.coerce
      .number({ error: "Limit must be a number" })
      .int("Limit must be a whole number")
      .min(1, "Limit must be at least 1")
      .max(50, "Limit cannot exceed 50")
      .default(20),
  }),
};
