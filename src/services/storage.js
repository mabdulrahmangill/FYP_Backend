/**
 * File storage service (SRS 3.1.1 / 3.2.10).
 * Uses Cloudinary when CLOUDINARY_* variables are configured; otherwise falls
 * back to local disk (server/uploads) so the app still works in development.
 */
import { v2 as cloudinary } from 'cloudinary';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

export const cloudinaryEnabled = () =>
  Boolean(env.cloudinary.cloudName && env.cloudinary.apiKey && env.cloudinary.apiSecret);

if (cloudinaryEnabled()) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
}

const safeName = (name) => name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);

/** Upload one multer file; resolves to { url, name, size }. */
export async function storeFile(file, folder = 'misc', publicBase = '') {
  const name = file.originalname;
  if (cloudinaryEnabled()) {
    const isImage = file.mimetype.startsWith('image/');
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `micro-internship/${folder}`,
          resource_type: isImage ? 'image' : 'raw',
          // raw files need the extension kept in the public_id so downloads open correctly
          public_id: isImage ? undefined : `${crypto.randomUUID()}-${safeName(name)}`,
          use_filename: isImage,
        },
        (err, res) => (err ? reject(err) : resolve(res))
      );
      stream.end(file.buffer);
    });
    return { url: result.secure_url, name, size: file.size };
  }
  await fs.mkdir(path.join(UPLOAD_DIR, folder), { recursive: true });
  const stored = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${safeName(name)}`;
  await fs.writeFile(path.join(UPLOAD_DIR, folder, stored), file.buffer);
  return { url: `${publicBase}/uploads/${folder}/${stored}`, name, size: file.size };
}
