import multer from "multer";
import { CloudinaryStorage } from "multer-storage-cloudinary";
import cloudinary from "../config/cloudinary.js";

// username-এ / \ ? & # % < > বা .. থাকলে Cloudinary-র folder path ভেঙে যেতে পারে
const safeFolderName = (name) =>
  String(name || "unknown")
    .replace(/[\/\\?&#%<>]/g, "_")
    .replace(/\.\./g, "_")
    .slice(0, 60) || "unknown";

const imageStorage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => {
    return {
      folder: `users/${safeFolderName(req.user?.username)}`,
      allowed_formats: ["jpg", "png", "jpeg", "webp"],
      resource_type: "image",
    };
  },
});

const imageUpload = multer({
  storage: imageStorage,
  limits: {
    fileSize: 10 * 1024 * 1024, // ১০MB max
    files: 2, // profileImage + coverImage
    fields: 30,
    fieldSize: 256 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const allowedExtensions = /\.(jpg|jpeg|png|webp)$/i;
    const extname = allowedExtensions.test(file.originalname);

    if (extname) {
      cb(null, true);
    } else {
      // 400, নইলে production-এ "Internal Server Error" দেখাত
      const err = new Error("Only image files are allowed!");
      err.status = 400;
      cb(err, false);
    }
  },
});

export default imageUpload;
