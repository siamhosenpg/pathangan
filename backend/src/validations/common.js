import { z } from "zod";

// MongoDB ObjectId (24-character hex) with a readable label in error messages.
// Usage: idField("receiverId") -> "receiverId is required" / "Invalid receiverId"
export const idField = (label = "ID") =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .toLowerCase()
    .pipe(z.string().regex(/^[0-9a-f]{24}$/, `Invalid ${label}`));

export const objectId = idField();

// Numeric ID from a URL param (e.g. userid) — converted from string to number
export const numericId = z.coerce
  .number({ error: "ID must be a number" })
  .int("ID must be a whole number")
  .positive("Invalid ID");

// Email: trim + lowercase first, then validate the format
export const emailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .pipe(z.email("Enter a valid email address"));

// New password (register / password change). bcrypt only uses the first 72 bytes
export const passwordSchema = z
  .string({ error: "Password is required" })
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password cannot exceed 72 characters")
  .regex(/[A-Za-z]/, "Password must contain at least one letter")
  .regex(/\d/, "Password must contain at least one number");

// Cursor-based pagination (generic)
export const paginationQuery = z.object({
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

// String lists such as tags / mentions.
// With FormData a single value arrives as a string, several as an array — both become an array.
// Usage: stringList("Tag").optional()
export const stringList = (label, { maxItems = 20, maxLength = 50 } = {}) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined; // not sent -> leave unchanged
      if (val === null) return [];
      const arr = Array.isArray(val) ? val : [val];
      return arr
        .map((item) => (typeof item === "string" ? item.trim() : item))
        .filter((item) => item !== "");
    },
    z
      .array(
        z
          .string({ error: `${label} is invalid` })
          .max(maxLength, `${label} cannot exceed ${maxLength} characters`),
        { error: `${label} list is invalid` },
      )
      .max(maxItems, `${label} list cannot have more than ${maxItems} items`),
  );

// Treat an empty string ("") as "not sent" (e.g. ?cursor=)
export const blankToUndefined = (schema) =>
  z.preprocess((val) => (val === "" ? undefined : val), schema);

const limitField = z.coerce
  .number({ error: "Limit must be a number" })
  .int("Limit must be a whole number")
  .min(1, "Limit must be at least 1")
  .max(50, "Limit cannot exceed 50")
  .default(10);

// createdAt-based cursor pagination (feeds, user posts, inbox ...)
export const dateCursorQuery = z.object({
  cursor: blankToUndefined(
    z.coerce.date({ error: "Invalid cursor" }).optional(),
  ),
  limit: limitField,
});

// page/limit pagination (comments, replies, users ...)
export const pageQuery = z.object({
  page: z.coerce
    .number({ error: "Page must be a number" })
    .int("Page must be a whole number")
    .min(1, "Page must be at least 1")
    .default(1),
  limit: limitField,
});

// ObjectId-based cursor pagination (answers, people suggestions ...)
export const idCursorQuery = z.object({
  cursor: blankToUndefined(idField("cursor").optional()),
  limit: limitField,
});
