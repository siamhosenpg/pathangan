// Cloudinary folder-এর নামে user-এর লেখা username বসানোর আগে পরিষ্কার করা।
// / \ ? & # % < > আর .. থাকলে folder path ভেঙে বা অন্য folder-এ চলে যেতে পারে
export const safeFolderName = (name) =>
  String(name || "unknown")
    .replace(/[\/\\?&#%<>]/g, "_")
    .replace(/\.\./g, "_")
    .slice(0, 60) || "unknown";
