import sharp from 'sharp';
import { AuthError } from '../auth/service.js';
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export async function normalizeImage(bytes, mime) {
 if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_UPLOAD_BYTES) throw new AuthError(413, 'FILE_SIZE_INVALID', 'Image must be between 1 byte and 8 MiB');
 const formats = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
 if (!formats[mime]) throw new AuthError(415, 'FILE_TYPE_INVALID', 'Only JPEG, PNG and WebP images are supported');
 try {
  const image = sharp(bytes, { limitInputPixels: 24000000, failOn: 'warning', animated: false });
  const metadata = await image.metadata();
  if (metadata.format !== formats[mime] || (metadata.pages ?? 1) !== 1) throw new Error('Invalid content');
  return await image.rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
 } catch { throw new AuthError(415, 'FILE_CONTENT_INVALID', 'Invalid or unsupported image content'); }
}
