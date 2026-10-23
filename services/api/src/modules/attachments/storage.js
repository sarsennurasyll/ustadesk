import { S3Client, CreateBucketCommand, HeadBucketCommand, GetBucketPolicyCommand, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AuthError } from '../auth/service.js';
export function createStorage(env = process.env) {
 let client, ready;
 const unavailable = () => new AuthError(503, 'STORAGE_UNAVAILABLE', 'Private storage unavailable');
 async function ensure() {
  if (!ready) ready = (async () => {
   let endpoint;
   try { endpoint = new URL(env.S3_ENDPOINT); } catch { throw unavailable(); }
   if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || !['http:', 'https:'].includes(endpoint.protocol) || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) throw unavailable();
   client = new S3Client({ endpoint: endpoint.href, region: env.S3_REGION || 'us-east-1', forcePathStyle: true, maxAttempts: 2, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } });
   try { await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET })); }
   catch (err) {
    if (err.$metadata?.httpStatusCode !== 404) throw err;
    try { await client.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET })); }
    catch (creationError) { if (creationError.name !== 'BucketAlreadyOwnedByYou') throw creationError; }
   }
   try { await client.send(new GetBucketPolicyCommand({ Bucket: env.S3_BUCKET })); throw unavailable(); }
   catch (err) { if (!['NoSuchBucketPolicy', 'NoSuchPolicy'].includes(err.name)) throw err; }
  })().catch(() => { ready = null; throw unavailable(); });
  return ready;
 }
 async function execute(command) { await ensure(); try { return await client.send(command); } catch { throw unavailable(); } }
 return {
  async putPdf(key, bytes) { await execute(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: bytes, ContentType: 'application/pdf', CacheControl: 'private, no-store' })); },
  async getPdf(key) { const result = await execute(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key })); return Buffer.from(await result.Body.transformToByteArray()); },
  async put(key, bytes) { await execute(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: bytes, ContentType: 'image/jpeg', CacheControl: 'private, no-store' })); },
  async remove(key) { await execute(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key })); },
  async sign(key) { await ensure(); return getSignedUrl(client, new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key, ResponseContentType: 'image/jpeg', ResponseContentDisposition: 'inline; filename="repair.jpg"', ResponseCacheControl: 'private, no-store' }), { expiresIn: 60 }); },
 };
}
