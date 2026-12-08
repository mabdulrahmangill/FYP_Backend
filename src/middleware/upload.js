/**
 * File upload handling (SRS 3.2.10): in-memory multer with a 10 MB cap per file
 * and an allow-list of formats (PDF, ZIP, images, plus DOC/DOCX for resumes).
 */
import multer from 'multer';
import path from 'node:path';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED = {
  '.pdf': ['application/pdf'],
  '.zip': ['application/zip', 'application/x-zip-compressed', 'application/octet-stream', 'multipart/x-zip'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.webp': ['image/webp'],
  '.gif': ['image/gif'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
};
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export const fileFilter = (kind) => (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimes = ALLOWED[ext];
  if (!mimes || !mimes.includes(file.mimetype)) {
    return cb(ApiError.badRequest('Unsupported file type. Allowed: PDF, ZIP, PNG, JPG, WEBP, GIF.'));
  }
  if ((kind === 'image') && !IMAGE_EXT.has(ext)) {
    return cb(ApiError.badRequest('Only image files (PNG, JPG, WEBP, GIF) are allowed here.'));
  }
  if (kind === 'resume' && !['.pdf', '.doc', '.docx'].includes(ext)) {
    return cb(ApiError.badRequest('Resume must be a PDF or Word document.'));
  }
  if (kind === 'submission' && ['.doc', '.docx'].includes(ext)) {
    return cb(ApiError.badRequest('Unsupported file type. Allowed: PDF, ZIP, PNG, JPG, WEBP, GIF.'));
  }
  cb(null, true);
};

const make = (kind, maxFiles) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: env.maxFileSizeMB * 1024 * 1024, files: maxFiles },
    fileFilter: fileFilter(kind),
  });

export const uploadSubmissionFiles = make('submission', 5).array('files', 5);
export const uploadSingle = (kind) => make(kind, 1).single('file');
