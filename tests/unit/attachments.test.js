import { it, expect } from 'vitest';
import sharp from 'sharp';
import { normalizeImage, MAX_UPLOAD_BYTES } from '../../services/api/src/modules/attachments/image.js';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';
it('checks MIME against decoded content, rejects corrupt/oversized content and strips metadata', async () => {
 const png = await sharp({ create: { width: 2400, height: 10, channels: 3, background: 'red' } }).png().withMetadata().toBuffer();
 const result = await normalizeImage(png, 'image/png');
 const info = await sharp(result).metadata();
 expect(info.format).toBe('jpeg');
 expect(info.width).toBe(2048);
 expect(info.exif).toBeUndefined();
 await expect(normalizeImage(png, 'image/jpeg')).rejects.toMatchObject({ code: 'FILE_CONTENT_INVALID' });
 await expect(normalizeImage(Buffer.from('<svg/>'), 'image/svg+xml')).rejects.toMatchObject({ status: 415 });
 await expect(normalizeImage(png.subarray(0, 32), 'image/png')).rejects.toMatchObject({ status: 415 });
 await expect(normalizeImage(Buffer.alloc(MAX_UPLOAD_BYTES + 1), 'image/png')).rejects.toMatchObject({ status: 413 });
 await expect(normalizeImage(Buffer.alloc(0), 'image/png')).rejects.toMatchObject({ status: 413 });
});
it('reports unconfigured/nonlocal storage honestly without sending data', async () => {
 await expect(createStorage({}).put('test', Buffer.from('test'))).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
 await expect(createStorage({ S3_ENDPOINT: 'https://example.test' }).sign('test')).rejects.toMatchObject({ status: 503 });
});
