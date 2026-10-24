import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { consumeAuthLimit } from '../../services/api/src/modules/auth/rate-limit.js';
import { AuthError } from '../../services/api/src/modules/auth/service.js';
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
const hash = token => createHash('sha256').update(token).digest('hex');
const sid = data => jwt.decode(data.accessToken).sid;
const post = (path, body) => request(app).post(`/api/v1/auth/${path}`).send(body);
const refresh = data => post('refresh', { refreshToken: data.refreshToken });
const me = data => request(app).get('/api/v1/auth/me').auth(data.accessToken, { type: 'bearer' });
async function owner() {
 const input = { name: 'Synthetic Session Owner', email: `sessions-${randomUUID()}@example.test`, password: 'placeholder-sessions-password', organizationName: 'Synthetic Sessions' };
 const result = await post('register', input);
 expect(result.status).toBe(201);
 return { ...result.body.data, input };
}
async function deliveredToken(email, expectedHash) {
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit URL required');
 await app.locals.waitForRecovery();
 let token;
 for (let attempt = 0; attempt < 30; attempt++) {
  const response = await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${email}`), origin));
  expect(response.status).toBe(200);
  const messages = await response.json();
  for (const row of messages.messages) {
   const message = await (await fetch(new URL(`/api/v1/message/${row.ID}`, origin))).json();
   const candidate = message.Text.match(/[A-Za-z0-9_-]{64}/)?.[0];
   if (candidate && (!expectedHash || hash(candidate) === expectedHash)) { token = candidate; break; }
  }
  if (token) break;
  await new Promise(resolve => setTimeout(resolve, 100));
 }
 expect(token).toHaveLength(64);
 return token;
}
afterAll(async () => { await app.locals.waitForRecovery(); await prisma.$disconnect(); });
describe('02-02 sessions and recovery with real PostgreSQL and local Mailpit', () => {
 it('rotates refresh, retains absolute expiry and revokes the session on replay', async () => {
  const data = await owner();
  const before = await prisma.session.findUniqueOrThrow({ where: { id: sid(data) } });
  const rotated = await refresh(data);
  expect(rotated.status).toBe(200);
  expect(rotated.body.data.refreshToken).not.toBe(data.refreshToken);
  const after = await prisma.session.findUniqueOrThrow({ where: { id: sid(data) } });
  expect(after.expiresAt).toEqual(before.expiresAt);
  expect(after.refreshTokenHash).toBe(hash(rotated.body.data.refreshToken));
  expect((await me(rotated.body.data)).status).toBe(200);
  expect((await refresh(data)).status).toBe(401);
  expect((await refresh(rotated.body.data)).status).toBe(401);
  expect((await me(rotated.body.data)).status).toBe(401);
  expect((await prisma.session.findUniqueOrThrow({ where: { id: sid(data) } })).revokedAt).not.toBeNull();
 });
 it('serializes concurrent refresh requests: one winner, replay revokes all descendants', async () => {
  const data = await owner();
  const results = await Promise.all([refresh(data), refresh(data)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 401]);
  const winner = results.find(r => r.status === 200).body.data;
  expect((await me(winner)).status).toBe(401);
  expect((await refresh(winner)).status).toBe(401);
 });
 it('bounds and isolates session lists, rejects foreign revocation for every role and logs out', async () => {
  const data = await owner();
  const foreign = await owner();
  const second = (await post('login', { email: data.input.email, password: data.input.password })).body.data;
  for (const role of ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']) {
   await prisma.organizationMember.update({ where: { id: data.membership.id }, data: { role } });
   const listed = await request(app).get('/api/v1/auth/sessions?pageSize=1').auth(data.accessToken, { type: 'bearer' });
   expect(listed.status).toBe(200);
   expect(listed.body.data.items).toHaveLength(1);
   expect(listed.body.data.pagination.total).toBe(2);
   expect(JSON.stringify(listed.body)).not.toMatch(/refreshToken|membershipId|passwordHash/);
   expect((await request(app).delete(`/api/v1/auth/sessions/${sid(foreign)}`).auth(data.accessToken, { type: 'bearer' })).status).toBe(404);
  }
  expect((await me(foreign)).status).toBe(200);
  expect((await request(app).get(`/api/v1/auth/sessions?organizationId=${foreign.organization.id}`).auth(data.accessToken, { type: 'bearer' })).status).toBe(400);
  expect((await request(app).get('/api/v1/auth/sessions?pageSize=101').auth(data.accessToken, { type: 'bearer' })).status).toBe(400);
  expect((await request(app).delete(`/api/v1/auth/sessions/${sid(second)}`).auth(data.accessToken, { type: 'bearer' })).status).toBe(200);
  expect((await refresh(second)).status).toBe(401);
  expect((await request(app).post('/api/v1/auth/logout').auth(data.accessToken, { type: 'bearer' })).status).toBe(200);
  expect((await me(data)).status).toBe(401);
  expect((await refresh(data)).status).toBe(401);
  expect((await request(app).get('/api/v1/auth/sessions')).status).toBe(401);
 });
 it('rejects expired refresh, inactive membership, invalid and wrong-scope tokens', async () => {
  const data = await owner();
  expect((await post('refresh', { refreshToken: data.accessToken })).status).toBe(400);
  expect((await post('refresh', { refreshToken: randomBytes(48).toString('base64url') })).status).toBe(401);
  expect((await post('refresh', { refreshToken: data.refreshToken, organizationId: data.organization.id })).status).toBe(400);
  await prisma.organizationMember.update({ where: { id: data.membership.id }, data: { active: false } });
  expect((await refresh(data)).status).toBe(401);
  await prisma.organizationMember.update({ where: { id: data.membership.id }, data: { active: true } });
  await prisma.session.update({ where: { id: sid(data) }, data: { expiresAt: new Date(0) } });
  expect((await refresh(data)).status).toBe(401);
 });
 it('delivers only locally, consumes reset once, changes password and revokes every user session', async () => {
  const data = await owner();
  const second = (await post('login', { email: data.input.email, password: data.input.password })).body.data;
  const foreign = await owner();
  const result = await post('forgot-password', { email: data.input.email });
  expect(result.status).toBe(202);
  expect(result.body).toEqual({ data: { accepted: true } });
  expect((await post('forgot-password', { email: `unknown-${randomUUID()}@example.test` })).body).toEqual(result.body);
  const token = await deliveredToken(data.input.email);
  const reset = await prisma.passwordReset.findUniqueOrThrow({ where: { tokenHash: hash(token) } });
  expect(reset.tokenHash).not.toBe(token);
  expect(reset.expiresAt.getTime() - Date.now()).toBeGreaterThan(800000);
  expect((await post('refresh', { refreshToken: token })).status).toBe(401);
  expect((await post('reset-password', { token: data.refreshToken, password: 'placeholder-new-password' })).status).toBe(401);
  const results = await Promise.all([1, 2].map(() => post('reset-password', { token, password: 'placeholder-new-password' })));
  expect(results.map(r => r.status).sort()).toEqual([200, 401]);
  expect((await me(data)).status).toBe(401);
  expect((await me(second)).status).toBe(401);
  expect((await refresh(second)).status).toBe(401);
  expect((await me(foreign)).status).toBe(200);
  expect((await post('login', { email: data.input.email, password: data.input.password })).status).toBe(401);
  expect((await post('login', { email: data.input.email, password: 'placeholder-new-password' })).status).toBe(200);
 });
 it('revokes superseded reset tokens and rejects expiry without changing the password', async () => {
  const data = await owner();
  await post('forgot-password', { email: data.input.email });
  const old = await deliveredToken(data.input.email);
  await post('forgot-password', { email: data.input.email });
  await app.locals.waitForRecovery();
  expect((await post('reset-password', { token: old, password: 'placeholder-new-password' })).status).toBe(401);
  const current = await prisma.passwordReset.findFirstOrThrow({ where: { userId: data.user.id, consumedAt: null } });
  await prisma.passwordReset.update({ where: { id: current.id }, data: { expiresAt: new Date(0) } });
  const token = await deliveredToken(data.input.email, current.tokenHash);
  expect(hash(token)).toBe(current.tokenHash);
  expect((await post('reset-password', { token, password: 'placeholder-new-password' })).status).toBe(401);
  expect((await post('login', { email: data.input.email, password: data.input.password })).status).toBe(200);
 });
 it('accepts recovery without disclosing SMTP failure and invalidates an undelivered reset', async () => {
  const data = await owner();
  const unavailable = createApp({ prisma, logger: createLogger('silent'), recoveryMailer: {
   configured: true,
   async sendReset() { throw new AuthError(503, 'MAIL_UNAVAILABLE', 'Local recovery mail unavailable'); },
  } });
  const result = await request(unavailable).post('/api/v1/auth/forgot-password').send({ email: data.input.email });
  expect(result.status).toBe(202);
  expect(result.body).toEqual({ data: { accepted: true } });
  await unavailable.locals.waitForRecovery();
  const reset = await prisma.passwordReset.findFirstOrThrow({ where: { userId: data.user.id } });
  expect(reset.consumedAt).not.toBeNull();
  expect(JSON.stringify(result.body)).not.toContain(reset.tokenHash);
  expect((await me(data)).status).toBe(200);
  const unconfigured = createApp({ prisma, logger: createLogger('silent'), recoveryMailer: { configured: false } });
  expect((await request(unconfigured).post('/api/v1/auth/forgot-password').send({ email: data.input.email })).body.error.code).toBe('MAIL_UNCONFIGURED');
 });
 it('enforces persistent atomic rate limits and HTTP recovery account limits', async () => {
  const identity = randomUUID();
  const otherClient = testClient();
  try {
   const attempts = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => consumeAuthLimit(i % 2 ? otherClient : prisma, 'test', identity, 3)));
   expect(attempts.filter(r => r.status === 'fulfilled')).toHaveLength(3);
   expect(attempts.filter(r => r.status === 'rejected').every(r => r.reason.status === 429)).toBe(true);
   const key = hash(`test:${identity}`);
   await prisma.authRateLimit.update({ where: { key }, data: { expiresAt: new Date(0) } });
   await expect(consumeAuthLimit(otherClient, 'test', identity, 3)).resolves.toBeUndefined();
   expect((await prisma.authRateLimit.findUniqueOrThrow({ where: { key } })).count).toBe(1);
  } finally { await otherClient.$disconnect(); }
  const email = `limited-${randomUUID()}@example.test`;
  for (let i = 0; i < 5; i++) expect((await post('forgot-password', { email })).status).toBe(202);
  const denied = await post('forgot-password', { email });
  expect(denied.status).toBe(429);
  expect(denied.body.error.code).toBe('RATE_LIMITED');
 });
});
