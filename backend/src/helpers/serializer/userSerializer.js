// কোন Field কে দেখতে পারবে তার একমাত্র তালিকা।
// User model-এ নতুন field যোগ করলে এখানেই ঠিক করুন সেটা কার জন্য।

// সবার জন্য খোলা
const PUBLIC_FIELDS = [
  "_id",
  "userid",
  "username",
  "name",
  "profileImage",
  "coverImage",
  "bio",
  "aboutText",
  "gender",
  "location",
  "website",
  "work",
  "educations",
  "badges",
  "verified",
  "greenmarkVerified",
  "accountType",
  "activityStats",
  "joinedAt",
  "createdAt",
];

// শুধু account-এর মালিক নিজে দেখবে
const OWNER_ONLY_FIELDS = [
  "email",
  "emailVerified",
  "phone",
  "dateOfBirth",
  "provider",
  "role",
  "accountStatus",
  "settings",
  "preferences",
  "terms",
];

// এগুলো কেউ দেখবে না, মালিকও না:
// password, googleId, pushToken, security (loginHistory), moderationHistory,
// suspension, warning, reportCount, deletedAt, deletedBy, lastActive

const OWNER_FIELDS = [...PUBLIC_FIELDS, ...OWNER_ONLY_FIELDS];

// .select() এর জন্য (DB থেকেই শুধু এই field আসবে)
export const PUBLIC_USER_SELECT = PUBLIC_FIELDS.join(" ");
export const OWNER_USER_SELECT = OWNER_FIELDS.join(" ");

// aggregate-এর $project এর জন্য
export const PUBLIC_USER_PROJECTION = Object.fromEntries(
  PUBLIC_FIELDS.map((field) => [field, 1]),
);

const pick = (obj, fields) => {
  const out = {};
  for (const field of fields) {
    if (obj[field] !== undefined) out[field] = obj[field];
  }
  return out;
};

// lean() করা user object থেকে শুধু অনুমোদিত field রাখে
export const toPublicUser = (user) => pick(user, PUBLIC_FIELDS);
export const toOwnerUser = (user) => pick(user, OWNER_FIELDS);
