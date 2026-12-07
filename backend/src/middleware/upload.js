import multer from "multer";

const ALLOWED_EXT = /\.(jpg|jpeg|png|webp|mp4|mov|mp3)$/i;
const ALLOWED_MIME =
  /^(image\/(jpeg|png|webp)|video\/(mp4|quicktime)|audio\/(mpeg|mp3))$/i;

const MB = 1024 * 1024;

// ধরন অনুযায়ী সর্বোচ্চ আকার। memory storage-এ পুরো ফাইল RAM-এ জমে, তাই ছবির সীমা
// ভিডিওর চেয়ে অনেক কম। frontend ছবি আরও ছোট করে পাঠালে এখানেও কমিয়ে দিন
const MAX_BYTES = { image: 15 * MB, video: 60 * MB, audio: 20 * MB };
const MAX_FILES = 10;

// ক্লায়েন্টের ভুল: 400 (সার্ভারের ভুল না, তাই বার্তা দেখানো যাবে)
const clientError = (message) => {
  const err = new Error(message);
  err.status = 400;
  return err;
};

const fileFilter = (req, file, cb) => {
  // frontend থেকে HEIC convert হয়ে আসে, তাই শুধু standard format
  const okExt = ALLOWED_EXT.test(file.originalname);
  const okMime = ALLOWED_MIME.test(file.mimetype);

  if (!okExt || !okMime) return cb(clientError("Invalid file type"), false);

  // একটার বেশি ভিডিও / অডিও এলে ফাইল RAM-এ জমার আগেই বাদ
  const kind = file.mimetype.split("/")[0].toLowerCase();
  const counts = (req.uploadCounts ||= { video: 0, audio: 0 });

  if (kind === "video" && ++counts.video > 1) {
    return cb(clientError("Only one video is allowed"), false);
  }
  if (kind === "audio" && ++counts.audio > 1) {
    return cb(clientError("Only one audio is allowed"), false);
  }

  cb(null, true);
};

// multer-এর memoryStorage-এর মতোই, তবে ফাইলের ধরন অনুযায়ী আলাদা আকারসীমা।
// সীমা পার হলেই সাথে সাথে থামে, বাকি অংশ RAM-এ জমে না
const typedMemoryStorage = {
  _handleFile(req, file, cb) {
    const kind = file.mimetype.split("/")[0].toLowerCase();
    const maxBytes = MAX_BYTES[kind] ?? 0;

    const chunks = [];
    let size = 0;
    let finished = false;

    const finish = (err, info) => {
      if (finished) return;
      finished = true;
      if (err) chunks.length = 0;
      cb(err, info);
    };

    file.stream.on("data", (chunk) => {
      if (finished) return; // থেমে গেছে, বাকি data ফেলে দেওয়া হচ্ছে
      size += chunk.length;
      if (size > maxBytes) {
        finish(new multer.MulterError("LIMIT_FILE_SIZE", file.fieldname));
        return;
      }
      chunks.push(chunk);
    });
    file.stream.on("error", (err) => finish(err));
    file.stream.on("end", () =>
      finish(null, { buffer: Buffer.concat(chunks), size }),
    );
  },

  _removeFile(req, file, cb) {
    delete file.buffer;
    cb(null);
  },
};

const upload = multer({
  storage: typedMemoryStorage, // sharp এর জন্য memory storage দরকার
  limits: {
    fileSize: MAX_BYTES.video, // সবচেয়ে বড় সীমা, নিচের সীমাগুলো ধরন অনুযায়ী আগেই কাজ করে
    files: MAX_FILES,
    fields: 60,
    fieldSize: 256 * 1024, // লেখা (text, tags ইত্যাদি) এর চেয়ে বড় হবে না
  },
  fileFilter,
});

export default upload;
