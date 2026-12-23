import { z } from "zod";
import { Expo } from "expo-server-sdk";
import { numericId, objectId, pageQuery, idCursorQuery } from "./common.js";

const jsonArray = (itemSchema, label) =>
  z.preprocess(
    (val) => {
      if (typeof val !== "string") return val;
      try {
        return JSON.parse(val);
      } catch {
        return null;
      }
    },
    z
      .array(itemSchema, { error: `${label} ডেটা সঠিক নয়` })
      .max(20, `${label} সর্বোচ্চ 20টি হতে পারবে`),
  );

const workItemSchema = z
  .object({
    _id: objectId.optional(),
    industry: z.string().trim().max(100).optional(),
    position: z.string().trim().max(100).optional(),
    duration: z.string().trim().max(50).optional(),
    status: z.enum(["running", "closed"]).optional(),
  })
  .strict();

const educationItemSchema = z
  .object({
    _id: objectId.optional(),
    institution: z.string().trim().max(100).optional(),
    degree: z.string().trim().max(100).optional(),
    duration: z.string().trim().max(50).optional(),
    status: z.enum(["running", "completed"]).optional(),
  })
  .strict();

export const getUserByUsernameSchema = {
  params: z.object({
    username: z.string().trim().min(1, "Username দিন").max(50),
  }),
};

export const updateUserSchema = {
  params: z.object({ userid: numericId }),
  body: z
    .object({
      name: z
        .string()
        .trim()
        .min(2, "নাম কমপক্ষে 2 অক্ষরের হতে হবে")
        .max(50, "নাম সর্বোচ্চ 50 অক্ষরের হতে পারবে")
        .optional(),
      username: z
        .string()
        .trim()
        .min(3, "Username কমপক্ষে 3 অক্ষরের হতে হবে")
        .max(60, "Username সর্বোচ্চ 60 অক্ষরের হতে পারবে")
        .regex(/^\S+$/, "Username-এ স্পেস থাকতে পারবে না")
        .optional(),
      bio: z
        .string()
        .trim()
        .max(300, "Bio সর্বোচ্চ 300 অক্ষরের হতে পারবে")
        .optional(),
      aboutText: z
        .string()
        .trim()
        .max(500, "About সর্বোচ্চ 500 অক্ষরের হতে পারবে")
        .optional(),
      gender: z
        .enum(["male", "female", "other"], {
          error: "Gender must be male, female, or other",
        })
        .optional(),
      location: z
        .string()
        .trim()
        .max(100, "Location সর্বোচ্চ 100 অক্ষরের হতে পারবে")
        .optional(),
      work: jsonArray(workItemSchema, "Work").optional(),
      educations: jsonArray(educationItemSchema, "Education").optional(),
      // পুরনো অ্যাপ খালি string পাঠালে error হবে না
      password: z
        .literal("", { error: "Use the change password option" })
        .optional(),
    })
    .strict(),
};

export const deleteUserSchema = {
  params: z.object({ userid: numericId }),
  body: z
    .object({
      password: z.string().min(1, "পাসওয়ার্ড দিন").optional(),
      confirmText: z.string().trim().min(1).optional(),
    })
    .strict(),
};

export const pushTokenSchema = {
  body: z
    .object({
      pushToken: z
        .string({ error: "Invalid push token" })
        .refine((t) => Expo.isExpoPushToken(t), "Invalid push token"),
    })
    .strict(),
};

export const acceptTermsSchema = {
  body: z
    .object({
      agreed: z
        .boolean({ error: "সম্মতি প্রয়োজন" })
        .refine((v) => v === true, "সম্মতি প্রয়োজন"),
    })
    .strict(),
};

export const getUsersSchema = { query: pageQuery };

export const getPeopleSchema = { query: idCursorQuery };
