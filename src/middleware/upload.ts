import fs from "node:fs";
import path from "node:path";

import multer from "multer";
import { v4 as uuidv4 } from "uuid";

import { config } from "../config.js";
import type { AcceptedMimeType } from "../types/index.js";

const uploadDirectory = path.resolve(process.cwd(), "uploads");
fs.mkdirSync(uploadDirectory, { recursive: true });

export const acceptedMimeTypes: AcceptedMimeType[] = [
  "image/jpeg",
  "image/png",
  "application/pdf",
];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDirectory);
  },
  filename: (_req, file, cb) => {
    cb(null, `${uuidv4()}-${file.originalname}`);
  },
});

const fileFilter: multer.Options["fileFilter"] = (_req, file, cb) => {
  if (!acceptedMimeTypes.includes(file.mimetype as AcceptedMimeType)) {
    cb(new Error("UNSUPPORTED_FORMAT"));
    return;
  }

  cb(null, true);
};

export const uploadMiddleware = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: config.maxFileSizeMb * 1024 * 1024,
  },
}).single("document");
