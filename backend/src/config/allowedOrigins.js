// যে সব website থেকে API-তে cookie সহ request আসতে পারবে।
// নতুন domain যোগ করলে শুধু এখানে করুন (CORS ও CSRF সুরক্ষা দুটোই এটা ব্যবহার করে)
export const ALLOWED_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:8081",
  "https://pathangan.vercel.app",
];
