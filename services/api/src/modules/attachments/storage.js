import { storageConfiguration } from '../../integration-config.js';
import { S3Client, CreateBucketCommand, HeadBucketCommand, GetBucketPolicyCommand, GetPublicAccessBlockCommand, GetBucketAclCommand, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AuthError } from '../auth/service.js';
export function createStorage(env = process.env) {
 const settings = storageConfiguration(env);
 let client, signer, ready;
 const unavailable = () => new AuthError(503, 'STORAGE_UNAVAILABLE', 'Private storage unavailable');
 async function ensure() {
  if (!ready) ready = (async () => {
   if (!settings.configured) throw unavailable();
   const options = { region: settings.region, forcePathStyle: settings.forcePathStyle, maxAttempts: 2,
    credentials: { accessKeyId: settings.accessKeyId, secretAccessKey: settings.secretAccessKey } };
   client = new S3Client({ ...options, endpoint: settings.endpoint });
   signer = settings.publicEndpoint === settings.endpoint ? client : new S3Client({ ...options, endpoint: settings.publicEndpoint });
   try { await client.send(new HeadBucketCommand({ Bucket: settings.bucket })); }
   catch (err) {
    if (err.$metadata?.httpStatusCode !== 404 || !settings.autoCreateBucket) throw err;
    try { await client.send(new CreateBucketCommand({ Bucket: settings.bucket })); }
    catch (creationError) { if (creationError.name !== 'BucketAlreadyOwnedByYou') throw creationError; }
   }
   if (settings.requirePrivateBucketCheck || !settings.remote) {
    try { await client.send(new GetBucketPolicyCommand({ Bucket: settings.bucket })); throw unavailable(); }
    catch (err) { if (!['NoSuchBucketPolicy', 'NoSuchPolicy'].includes(err.name)) throw err; }
    if (settings.remote) {
     const acl = await client.send(new GetBucketAclCommand({ Bucket: settings.bucket }));
     if (!acl.Owner?.ID || !acl.Grants?.length || acl.Grants.some(grant =>
      grant.Grantee?.Type !== 'CanonicalUser' || grant.Grantee.ID !== acl.Owner.ID)) throw unavailable();
    }
   } else {
    // No public-policy/ACL assumption: all four provider-enforced blocks required.
    const { PublicAccessBlockConfiguration: blocks } = await client.send(new GetPublicAccessBlockCommand({ Bucket: settings.bucket }));
    if (!['BlockPublicAcls', 'IgnorePublicAcls', 'BlockPublicPolicy', 'RestrictPublicBuckets'].every(key => blocks?.[key] === true)) throw unavailable();
   }
  })().catch(() => { ready = null; throw unavailable(); });
  return ready;
 }
 async function execute(command) { await ensure(); try { return await client.send(command); } catch { throw unavailable(); } }
 return {
  async putPdf(key, bytes) { await execute(new PutObjectCommand({ Bucket: settings.bucket, Key: key, Body: bytes, ContentType: 'application/pdf', CacheControl: 'private, no-store' })); },
  async getPdf(key) { const result = await execute(new GetObjectCommand({ Bucket: settings.bucket, Key: key })); return Buffer.from(await result.Body.transformToByteArray()); },
  async put(key, bytes) { await execute(new PutObjectCommand({ Bucket: settings.bucket, Key: key, Body: bytes, ContentType: 'image/jpeg', CacheControl: 'private, no-store' })); },
  async remove(key) { await execute(new DeleteObjectCommand({ Bucket: settings.bucket, Key: key })); },
  async sign(key) { await ensure(); return getSignedUrl(signer, new GetObjectCommand({ Bucket: settings.bucket, Key: key, ResponseContentType: 'image/jpeg', ResponseContentDisposition: 'inline; filename="repair.jpg"', ResponseCacheControl: 'private, no-store' }), { expiresIn: 60 }); },
 };
}
