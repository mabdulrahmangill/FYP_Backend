/** Generic single-file upload used for avatars, company logos and resumes. */
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler, sendSuccess } from '../utils/helpers.js';
import { storeFile } from '../services/storage.js';

export const uploadFile = (folder) =>
  asyncHandler(async (req, res) => {
    if (!req.file) throw ApiError.badRequest('Please choose a file to upload.');
    const out = await storeFile(req.file, folder, `${req.protocol}://${req.get('host')}`);
    sendSuccess(res, out, 'File uploaded successfully.', 201);
  });
