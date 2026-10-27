import { z } from 'zod';
import { isIP } from 'node:net';

const empty = value => value === '' ? undefined : value;
const optionalText = z.preprocess(empty, z.string().min(1).optional());
const flag = z.preprocess(empty, z.enum(['true', 'false']).transform(value => value === 'true').optional());
export const isLoopback = host => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
const endpoint = z.preprocess(empty, z.string().refine(value => {
 try {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && url.pathname === '/';
 } catch { return false; }
}).optional());
const environment = z.enum(['development', 'test', 'production']).default('development');
const storageSchema = z.object({
 NODE_ENV: environment, S3_ENDPOINT: endpoint, S3_PUBLIC_ENDPOINT: endpoint,
 S3_ALLOW_REMOTE: flag, S3_FORCE_PATH_STYLE: flag, S3_REQUIRE_PRIVATE_BUCKET_CHECK: flag,
 S3_BUCKET: optionalText, S3_REGION: optionalText, S3_ACCESS_KEY_ID: optionalText, S3_SECRET_ACCESS_KEY: optionalText,
}).superRefine((data, context) => {
 const allow = data.S3_ALLOW_REMOTE ?? data.NODE_ENV === 'production';
 for (const field of ['S3_ENDPOINT', 'S3_PUBLIC_ENDPOINT']) {
  if (!data[field] || !URL.canParse(data[field])) continue;
  const url = new URL(data[field]);
  if (!isLoopback(url.hostname) && (!allow || (data.NODE_ENV === 'production' && url.protocol !== 'https:'))) {
   context.addIssue({ code: 'custom', path: [field], message: 'Remote endpoint not permitted' });
  }
 }
 if (data.NODE_ENV === 'production' && data.S3_ENDPOINT) {
  for (const field of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
   if (!data[field]) context.addIssue({ code: 'custom', path: [field], message: 'Production storage configuration required' });
  }
 }
 if (data.S3_PUBLIC_ENDPOINT && !data.S3_ENDPOINT) context.addIssue({ code: 'custom', path: ['S3_ENDPOINT'], message: 'Storage origin required' });
});
const mailbox = value => {
 const match = /^(?:[^<>@\r\n,;]{1,100}\s*)?<([^<>\r\n]+)>$/.exec(value);
 return !/[\r\n]/.test(value) && z.email().safeParse(match ? match[1] : value).success;
};
const smtpHost = value => isIP(value) > 0 || value.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
const mailSchema = z.object({
 SMTP_HOST: z.preprocess(empty, z.string().max(253).refine(smtpHost).optional()),
 SMTP_PORT: z.preprocess(empty, z.coerce.number().int().min(1).max(65535).optional()),
 SMTP_SECURE: flag, SMTP_ALLOW_REMOTE: flag, SMTP_USER: optionalText, SMTP_PASSWORD: optionalText,
 SMTP_FROM: z.preprocess(empty, z.string().trim().max(354).refine(mailbox).optional()),
}).superRefine((data, context) => {
 if (data.SMTP_ALLOW_REMOTE) {
  for (const field of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM']) {
   if (!data[field]) context.addIssue({ code: 'custom', path: [field], message: 'Remote SMTP configuration required' });
  }
 }
 if (Boolean(data.SMTP_USER) !== Boolean(data.SMTP_PASSWORD)) context.addIssue({ code: 'custom', path: ['SMTP_USER', 'SMTP_PASSWORD'], message: 'SMTP credentials must be paired' });
});

function parsed(schema, env, strict) {
 const result = schema.safeParse(env);
 if (result.success) return result.data;
 if (strict) throw new Error('Invalid environment: ' + [...new Set(result.error.issues.map(issue => issue.path.join('.')))].join(', '));
 return null;
}
export function storageConfiguration(env, strict = false) {
 const data = parsed(storageSchema, env, strict);
 if (!data) return { configured: false };
 const remote = Boolean(data.S3_ENDPOINT && !isLoopback(new URL(data.S3_ENDPOINT).hostname));
 return {
  configured: Boolean(data.S3_ENDPOINT && data.S3_BUCKET && data.S3_ACCESS_KEY_ID && data.S3_SECRET_ACCESS_KEY),
  endpoint: data.S3_ENDPOINT, publicEndpoint: data.S3_PUBLIC_ENDPOINT || data.S3_ENDPOINT,
  region: data.S3_REGION || 'us-east-1', bucket: data.S3_BUCKET,
  accessKeyId: data.S3_ACCESS_KEY_ID, secretAccessKey: data.S3_SECRET_ACCESS_KEY,
  forcePathStyle: data.S3_FORCE_PATH_STYLE ?? true, remote, autoCreateBucket: data.NODE_ENV !== 'production',
  requirePrivateBucketCheck: data.S3_REQUIRE_PRIVATE_BUCKET_CHECK ?? !(remote && data.NODE_ENV === 'production'),
 };
}
export function smtpConfiguration(env, strict = false) {
 const data = parsed(mailSchema, env, strict);
 if (!data) return { configured: false };
 const remoteAllowed = data.SMTP_ALLOW_REMOTE === true;
 const configured = Boolean(data.SMTP_HOST && data.SMTP_PORT && (remoteAllowed || isLoopback(data.SMTP_HOST)));
 const secure = data.SMTP_SECURE ?? false;
 return { configured, from: data.SMTP_FROM, options: {
  host: data.SMTP_HOST, port: data.SMTP_PORT, secure,
  ignoreTLS: !remoteAllowed && !secure, requireTLS: remoteAllowed && !secure,
  ...(data.SMTP_USER ? { auth: { user: data.SMTP_USER, pass: data.SMTP_PASSWORD } } : {}),
  ...(remoteAllowed ? { tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true } } : {}),
  connectionTimeout: 3000, greetingTimeout: 3000, socketTimeout: 5000,
 } };
}
export function validateIntegrationEnv(env) {
 storageConfiguration(env, true);
 smtpConfiguration(env, true);
}
