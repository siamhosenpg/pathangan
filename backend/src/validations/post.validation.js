import { z } from "zod";
import {
  objectId,
  stringList,
  blankToUndefined,
  dateCursorQuery,
} from "./common.js";

const privacySchema = z.enum(["public", "private"], {
  error: "Invalid privacy value",
});

// ── field গুলো (Post model-এর সীমার সাথে মিল রাখা: title 120, text 5000) ──
const titleField = z
  .string({ error: "Title সঠিক নয়" })
  .trim()
  .max(120, "Title সর্বোচ্চ 120 অক্ষরের হতে পারবে");

const textField = z
  .string({ error: "Text সঠিক নয়" })
  .trim()
  .max(5000, "Text সর্বোচ্চ 5000 অক্ষরের হতে পারবে");

const locationField = z
  .string({ error: "Location সঠিক নয়" })
  .trim()
  .max(100, "Location সর্বোচ্চ 100 অক্ষরের হতে পারবে");

const questionTextField = z
  .string({ error: "প্রশ্ন লিখুন" })
  .trim()
  .max(5000, "প্রশ্ন সর্বোচ্চ 5000 অক্ষরের হতে পারবে");

const courseTitleField = z
  .string({ error: "Course title is required" })
  .trim()
  .min(1, "Course title is required")
  .max(150, "Course title সর্বোচ্চ 150 অক্ষরের হতে পারবে");

const courseDescriptionField = z
  .string({ error: "Description সঠিক নয়" })
  .trim()
  .max(5000, "Description সর্বোচ্চ 5000 অক্ষরের হতে পারবে");

const priceField = z.coerce
  .number({ error: "Invalid price" })
  .min(0, "Invalid price");

// ── শুধু :id param লাগে এমন route (getPostById, deletePost) ──
export const postIdSchema = {
  params: z.object({ id: objectId }),
};

// GET /posts/user/:userid/count  (এখানে userid = MongoDB _id)
export const userPostCountSchema = {
  params: z.object({ userid: objectId }),
};

// POST /posts  (multer-এর পরে validate চলবে; ফাইল Zod-এ আসে না)
export const createPostSchema = {
  body: z
    .object({
      title: titleField.optional(),
      text: textField.optional(),
      location: locationField.optional(),
      tags: stringList("Tag").optional(),
      mentions: stringList("Mention").optional(),
      privacy: privacySchema.default("public"),
    })
    .strict(),
};

// POST /posts/create/question
export const createQuestionSchema = {
  body: z
    .object({
      questionText: questionTextField,
      tags: stringList("Tag").optional(),
      privacy: privacySchema.default("public"),
    })
    .strict(),
};

// POST /posts/create/course  (multer-এর পরে validate চলবে)
export const createCourseSchema = {
  body: z
    .object({
      title: courseTitleField,
      description: courseDescriptionField.optional(),
      price: priceField.optional(),
      tags: stringList("Tag").optional(),
      privacy: privacySchema.default("public"),
    })
    .strict(),
};

// PUT /posts/:id
// media, type, price-এর বাইরের কিছু (userid, moderationStatus ইত্যাদি) পাঠালে 400 আসবে
export const updatePostSchema = {
  params: z.object({ id: objectId }),
  body: z
    .object({
      content: z
        .object({
          title: titleField.optional(),
          text: textField.optional(),
          location: locationField.optional(),
          tags: stringList("Tag").optional(),
          mentions: stringList("Mention").optional(),
        })
        .strict()
        .optional(),
      question: z
        .object({
          questionText: questionTextField.optional(),
          tags: stringList("Tag").optional(),
        })
        .strict()
        .optional(),
      course: z
        .object({
          title: courseTitleField.optional(),
          description: courseDescriptionField.optional(),
          price: priceField.optional(),
          tags: stringList("Tag").optional(),
        })
        .strict()
        .optional(),
      privacy: privacySchema.optional(),
    })
    .strict(),
};

// GET /posts/user/:userid?cursor=&limit=&postType=
export const getPostsByUserIdSchema = {
  params: z.object({ userid: objectId }),
  query: dateCursorQuery.extend({
    postType: blankToUndefined(
      z
        .enum(["post", "question", "course"], { error: "Invalid post type" })
        .optional(),
    ),
  }),
};

// GET /posts?cursor=&limit=
export const getPostsSchema = { query: dateCursorQuery };
