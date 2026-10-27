import { afterEach, expect, it, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { S3Client } from '@aws-sdk/client-s3';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';
import { createRecoveryMailer } from '../../services/api/src/modules/auth/mail.js';
import { createDeliveryAdapters } from '../../services/api/src/modules/notifications/adapters.js';
import { storageConfiguration, smtpConfiguration } from '../../services/api/src/integration-config.js';
import { parseEnv } from '../../services/api/src/config.js';
import { createLogger } from '../../services/api/src/logger.js';
import { startServer } from '../../services/api/src/server.js';

const storageEnv = (extra = {}) => ({ NODE_ENV: 'production', S3_ENDPOINT: 'https://private-storage.example.test',
 S3_PUBLIC_ENDPOINT: 'https://files.example.test', S3_BUCKET: 'synthetic-private', S3_ACCESS_KEY_ID: 'placeholder-access',
 S3_SECRET_ACCESS_KEY: 'placeholder-storage-secret', ...extra });
const mailEnv = (extra = {}) => ({ NOTIFICATIONS_EXTERNAL_ENABLED: 'true', SMTP_ALLOW_REMOTE: 'true', SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587',
 SMTP_USER: 'synthetic@example.test', SMTP_PASSWORD: 'placeholder-smtp-password', SMTP_FROM: 'UstaDesk <robot@example.test>', ...extra });
const blocks = { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true };
const missingPolicy = () => Object.assign(new Error('synthetic no policy'), { name: 'NoSuchBucketPolicy' });
afterEach(() => vi.restoreAllMocks());

it('signs an actual SDK URL on the separate public host without any public-host network call', async () => {
 const commands = [];
 vi.spyOn(S3Client.prototype, 'send').mockImplementation(async function (command) {
  commands.push([command.constructor.name, (await this.config.endpoint()).hostname]);
  return command.constructor.name === 'GetPublicAccessBlockCommand' ? { PublicAccessBlockConfiguration: blocks } : {};
 });
 const url = new URL(await createStorage(storageEnv()).sign('private/repair.jpg'));
 expect(url.hostname).toBe('files.example.test');
 expect(url.pathname).toBe('/synthetic-private/private/repair.jpg');
 expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
 expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
 expect(commands).toEqual([['HeadBucketCommand', 'private-storage.example.test'], ['GetPublicAccessBlockCommand', 'private-storage.example.test']]);
});
it('honors virtual-host signing and sends object bytes only to the private endpoint without a public ACL', async () => {
 const sent = [];
 vi.spyOn(S3Client.prototype, 'send').mockImplementation(async command => {
  sent.push(command); return command.constructor.name === 'GetPublicAccessBlockCommand' ? { PublicAccessBlockConfiguration: blocks } : {};
 });
 const storage = createStorage(storageEnv({ S3_FORCE_PATH_STYLE: 'false' }));
 await storage.put('private/image.jpg', Buffer.from('synthetic bytes'));
 const url = new URL(await storage.sign('private/image.jpg'));
 expect(url.hostname).toBe('synthetic-private.files.example.test');
 const put = sent.find(command => command.constructor.name === 'PutObjectCommand');
 expect(put.input.Body).toEqual(Buffer.from('synthetic bytes'));
 expect(put.input.ACL).toBeUndefined();
 expect(put.input.CacheControl).toBe('private, no-store');
});
it('keeps loopback defaults and rejects unapproved remote dev/test endpoints before SDK I/O', async () => {
 const io = vi.spyOn(S3Client.prototype, 'send').mockImplementation(async command => {
  if (command.constructor.name === 'GetBucketPolicyCommand') throw missingPolicy();
  return {};
 });
 const local = storageEnv({ NODE_ENV: 'development', S3_ENDPOINT: 'http://127.0.0.1:9000', S3_PUBLIC_ENDPOINT: '' });
 expect(new URL(await createStorage(local).sign('synthetic.jpg')).hostname).toBe('127.0.0.1');
 expect(io.mock.calls.some(([command]) => command.constructor.name === 'GetBucketPolicyCommand')).toBe(true);
 io.mockClear();
 for (const NODE_ENV of ['development', 'test']) {
  await expect(createStorage(storageEnv({ NODE_ENV })).sign('synthetic.jpg')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
 }
 expect(io).not.toHaveBeenCalled();
});
it('fails closed for a public/unknown remote bucket or privacy API failure', async () => {
 const send = vi.spyOn(S3Client.prototype, 'send');
 for (const response of [undefined, {}, { ...blocks, BlockPublicPolicy: false }, { ...blocks, RestrictPublicBuckets: false }]) {
  send.mockImplementation(async command => command.constructor.name === 'GetPublicAccessBlockCommand' ? { PublicAccessBlockConfiguration: response } : {});
  await expect(createStorage(storageEnv()).sign('synthetic.jpg')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
 }
 send.mockImplementation(async command => { if (command.constructor.name === 'GetPublicAccessBlockCommand') throw new Error('synthetic permission failure'); return {}; });
 await expect(createStorage(storageEnv()).sign('synthetic.jpg')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
});
it('supports the explicit compatible policy/ACL check and rejects bucket policies or non-owner grants', async () => {
 let acl = { Owner: { ID: 'synthetic-owner' }, Grants: [{ Grantee: { Type: 'CanonicalUser', ID: 'synthetic-owner' }, Permission: 'FULL_CONTROL' }] };
 let policy = false;
 const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation(async command => {
  if (command.constructor.name === 'GetBucketPolicyCommand') { if (!policy) throw missingPolicy(); return { Policy: '{}' }; }
  if (command.constructor.name === 'GetBucketAclCommand') return acl;
  return {};
 });
 const env = storageEnv({ S3_REQUIRE_PRIVATE_BUCKET_CHECK: 'true' });
 expect(new URL(await createStorage(env).sign('synthetic.jpg')).hostname).toBe('files.example.test');
 expect(send.mock.calls.some(([command]) => command.constructor.name === 'GetPublicAccessBlockCommand')).toBe(false);
 acl = { Owner: { ID: 'synthetic-owner' }, Grants: [{ Grantee: { Type: 'Group', URI: 'http://acs.amazonaws.com/groups/global/AllUsers' } }] };
 await expect(createStorage(env).sign('synthetic.jpg')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
 policy = true;
 await expect(createStorage(env).sign('synthetic.jpg')).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
});
it('never provisions a missing production bucket implicitly', async () => {
 const send = vi.spyOn(S3Client.prototype, 'send').mockRejectedValue(Object.assign(new Error('synthetic missing'), { $metadata: { httpStatusCode: 404 } }));
 await expect(createStorage(storageEnv()).put('synthetic.jpg', Buffer.from('synthetic'))).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
 expect(send).toHaveBeenCalledOnce();
 expect(send.mock.calls[0][0].constructor.name).toBe('HeadBucketCommand');
});
it('rejects unsafe production endpoint/configuration with field names only before server/database startup', async () => {
 const base = { DATABASE_URL: 'postgresql://localhost/ustadesk_test', JWT_ACCESS_SECRET: 'placeholder-access-secret-at-least-32', NODE_ENV: 'production' };
 for (const override of [{ S3_ENDPOINT: 'http://remote.example.test' }, { S3_PUBLIC_ENDPOINT: 'http://files.example.test' },
   { S3_ENDPOINT: 'https://placeholder-user:placeholder-password@remote.example.test' }, { S3_ENDPOINT: 'malformed-placeholder-url' },
   { S3_ALLOW_REMOTE: 'FALSE' }]) {
  const input = { ...base, ...storageEnv(), ...override };
  await expect(startServer(input)).rejects.toThrow(/^Invalid environment: S3_/);
  try { parseEnv(input); } catch (error) {
   expect(error.message).not.toContain('placeholder-password');
   expect(error.message).not.toContain('remote.example.test');
  }
 }
 expect(storageConfiguration(storageEnv({ S3_ALLOW_REMOTE: 'false' })).configured).toBe(false);
});
it('requires explicit remote mail opt-in, complete credentials and a single safe sender', async () => {
 expect(smtpConfiguration({ SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587' }).configured).toBe(false);
 for (const override of [{ SMTP_HOST: 'smtp.example.test:587' }, { SMTP_HOST: 'https://smtp.example.test' }, { SMTP_FROM: '' }, { SMTP_USER: '' }, { SMTP_PASSWORD: '' }, { SMTP_PORT: '0' },
   { SMTP_FROM: 'robot@example.test\r\nBcc: other@example.test' }, { SMTP_ALLOW_REMOTE: 'TRUE' }]) {
  expect(smtpConfiguration(mailEnv(override)).configured).toBe(false);
  const input = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://localhost/ustadesk_test',
   JWT_ACCESS_SECRET: 'placeholder-access-secret-at-least-32', ...mailEnv(override) };
  expect(() => parseEnv(input)).toThrow('SMTP_');
  await expect(startServer(input)).rejects.toThrow(/^Invalid environment: SMTP_/);
 }
});
it.each(['false', 'true'])('uses authenticated mandatory TLS and configured sender for recovery and notifications (implicit=%s)', async secure => {
 const sendMail = vi.fn().mockResolvedValue({ accepted: ['synthetic@example.test'] }), close = vi.fn();
 const factory = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail, close });
 const env = mailEnv({ SMTP_SECURE: secure, SMTP_PORT: secure === 'true' ? '465' : '587' });
 const recovery = createRecoveryMailer(env);
 expect(recovery.configured).toBe(true);
 await recovery.sendReset('synthetic@example.test', 'placeholder-reset-token');
 await recovery.sendInvitation('synthetic@example.test', 'placeholder-invitation-token');
 expect(await createDeliveryAdapters(env).email('synthetic@example.test', { subject: 'Synthetic', text: 'Synthetic' }, 'synthetic')).toEqual({ state: 'DELIVERED' });
 expect(await createDeliveryAdapters(env).push()).toEqual({ state: 'UNCONFIGURED', errorCode: 'EXPO_UNCONFIGURED' });
 for (const [options] of factory.mock.calls) {
  expect(options).toMatchObject({ secure: secure === 'true', requireTLS: secure !== 'true', ignoreTLS: false,
   auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true } });
 }
 expect(sendMail.mock.calls.every(([message]) => message.from === env.SMTP_FROM)).toBe(true);
 expect(close).toHaveBeenCalledTimes(3);
});
it('keeps plaintext Mailpit defaults and sanitizes TLS/auth/factory failures without claiming delivery', async () => {
 const configured = smtpConfiguration({ SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025' });
 expect(configured.options).toMatchObject({ secure: false, ignoreTLS: true, requireTLS: false });
 const factory = vi.spyOn(nodemailer, 'createTransport').mockImplementation(() => { throw new Error('placeholder-smtp-password'); });
 await expect(createRecoveryMailer(mailEnv()).sendReset('synthetic@example.test', 'placeholder')).rejects.toMatchObject({ code: 'MAIL_UNAVAILABLE' });
 expect(await createDeliveryAdapters(mailEnv()).email('synthetic@example.test', {}, 'synthetic')).toEqual({ state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' });
 const close = vi.fn(); factory.mockReturnValue({ sendMail: vi.fn().mockRejectedValue(new Error('synthetic TLS failure')), close });
 await expect(createRecoveryMailer(mailEnv()).sendReset('synthetic@example.test', 'placeholder')).rejects.toMatchObject({ code: 'MAIL_UNAVAILABLE' });
 expect(close).toHaveBeenCalledOnce();
});
it('redacts SMTP and S3 credentials in actual structured logger output', () => {
 let output = '';
 const logger = createLogger('info', { write(value) { output += value; } });
 logger.info({ SMTP_PASSWORD: 'placeholder-mail-private', S3_SECRET_ACCESS_KEY: 'placeholder-storage-private', env: { SMTP_PASSWORD: 'placeholder-nested-mail-private', S3_SECRET_ACCESS_KEY: 'placeholder-nested-storage-private' } });
 for (const value of ['placeholder-mail-private', 'placeholder-storage-private', 'placeholder-nested-mail-private', 'placeholder-nested-storage-private']) expect(output).not.toContain(value);
 expect(JSON.parse(output).SMTP_PASSWORD).toBe('[REDACTED]');
 expect(JSON.parse(output).env.S3_SECRET_ACCESS_KEY).toBe('[REDACTED]');
});

it('keeps external notification email unconfigured until its separate delivery switch is enabled', async () => {
 const factory = vi.spyOn(nodemailer, 'createTransport');
 for (const value of [undefined, 'false']) {
  const adapters = createDeliveryAdapters(mailEnv({ NOTIFICATIONS_EXTERNAL_ENABLED: value }));
  expect(await adapters.email('synthetic@example.test', {}, 'synthetic')).toEqual({ state: 'UNCONFIGURED', errorCode: 'MAIL_UNCONFIGURED' });
 }
 expect(factory).not.toHaveBeenCalled();
});
