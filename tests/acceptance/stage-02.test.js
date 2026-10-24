import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { mobileHarness } from '../integration/mobile-auth.js';
let h;
beforeAll(async () => { h = await mobileHarness(); });
afterAll(async () => { await h?.close(); });
const auth = data => ({ headers: { Authorization: `Bearer ${data.accessToken}` } });
const api = path => '/api/v1/' + path;
const digest = token => createHash('sha256').update(token).digest('hex');
async function mailToken(email) {
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit required');
 let messages;
 for (let attempt = 0; attempt < 30; attempt++) {
  const response = await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${email}`), origin));
  expect(response.status).toBe(200);
  messages = await response.json();
  if (messages.messages.length) break;
  await new Promise(resolve => setTimeout(resolve, 100));
 }
 expect(messages.messages.length).toBeGreaterThan(0);
 const message = await (await fetch(new URL(`/api/v1/message/${messages.messages[0].ID}`, origin))).json();
 return message.Text.match(/[A-Za-z0-9_-]{64}/)[0];
}
describe('Stage 02 complete identity, tenant and mobile acceptance', () => {
 it('registers owner and organization atomically; duplicate rolls back', async () => {
  const { data, credentials } = await h.register();
  expect(data.membership.role).toBe('OWNER');
  const where = { name: credentials.organizationName };
  const count = await h.prisma.organization.count({ where });
  await expect(h.post('auth/register', credentials)).rejects.toMatchObject({ response: { status: 409 } });
  expect(await h.prisma.organization.count({ where })).toBe(count);
  expect(await h.prisma.organizationMember.count({ where: { userId: data.user.id, organizationId: data.organization.id } })).toBe(1);
 });
 it('uses Argon2id hashes and allows valid login', async () => {
  const { data, credentials } = await h.register();
  const user = await h.prisma.user.findUniqueOrThrow({ where: { id: data.user.id } });
  expect(user.passwordHash).toMatch(/^\$argon2id\$/);
  expect(await argon2.verify(user.passwordHash, credentials.password)).toBe(true);
  const logged = await h.post('auth/login', { email: credentials.email, password: credentials.password });
  expect(logged.user.id).toBe(data.user.id);
 });
 it('rejects incorrect login and client role escalation', async () => {
  const { credentials } = await h.register();
  await expect(h.post('auth/login', { email: credentials.email, password: 'placeholder-wrong-password' })).rejects.toMatchObject({ response: { status: 401 } });
  await expect(h.post('auth/login', { email: credentials.email, password: credentials.password, role: 'OWNER' })).rejects.toMatchObject({ response: { status: 400 } });
 });
 it('whitelists identity without secrets and requires a session', async () => {
  const { data } = await h.register();
  const response = await h.client.get(api('auth/me'), auth(data));
  expect(Object.keys(response.data.data).sort()).toEqual(['membership', 'organization', 'user']);
  expect(JSON.stringify(response.data)).not.toMatch(/password|Hash|Token/);
  await expect(h.client.get(api('auth/me'))).rejects.toMatchObject({ response: { status: 401 } });
 });
 it('rotates refresh, detects reuse and revokes descendants', async () => {
  const { data } = await h.register();
  const next = await h.post('auth/refresh', { refreshToken: data.refreshToken });
  expect(next.refreshToken).not.toBe(data.refreshToken);
  await expect(h.post('auth/refresh', { refreshToken: data.refreshToken })).rejects.toMatchObject({ response: { status: 401 } });
  await expect(h.client.get(api('auth/me'), auth(next))).rejects.toMatchObject({ response: { status: 401 } });
 });
 it('logs out and denies refresh afterwards', async () => {
  const { data } = await h.register();
  expect((await h.client.post(api('auth/logout'), {}, auth(data))).data.data.revoked).toBe(true);
  await expect(h.post('auth/refresh', { refreshToken: data.refreshToken })).rejects.toMatchObject({ response: { status: 401 } });
 });
 it('enforces persisted session expiry in mobile routing state', async () => {
  const { data } = await h.register();
  await h.prisma.session.update({ where: { id: jwt.decode(data.accessToken).sid }, data: { expiresAt: new Date(0) } });
  const c = h.controller(data);
  await c.session.bootstrap();
  expect(c.session.store.getState()).toMatchObject({ status: 'anonymous', identity: null });
  expect(c.saved()).toBeNull();
 });
 it('denies cross-tenant reads and ignores spoofed tenant headers', async () => {
  const first = (await h.register()).data;
  const foreign = (await h.register()).data;
  await expect(h.client.get(api(`organizations/${foreign.organization.id}/members`), auth(first))).rejects.toMatchObject({ response: { status: 404 } });
  const response = await h.client.get(api(`auth/me?organizationId=${foreign.organization.id}`), { headers: { ...auth(first).headers, 'X-Organization-Id': foreign.organization.id } });
  expect(response.data.data.organization.id).toBe(first.organization.id);
 });
 it('reads current database roles and limits member mutation to owner', async () => {
  const { data } = await h.register();
  const base = api(`organizations/${data.organization.id}`);
  for (const role of ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']) {
   await h.prisma.organizationMember.update({ where: { id: data.membership.id }, data: { role } });
   if (role === 'TECHNICIAN') await expect(h.client.get(base + '/members', auth(data))).rejects.toMatchObject({ response: { status: 403 } });
   else expect((await h.client.get(base + '/members', auth(data))).data.data.items[0].role).toBe(role);
   if (role !== 'OWNER') await expect(h.client.patch(base + '/settings', { locale: 'ru', timeZone: 'Asia/Almaty' }, auth(data))).rejects.toMatchObject({ response: { status: 403 } });
  }
 });
 it('delivers a one-use invitation locally and rejects reuse', async () => {
  const { data } = await h.register();
  const email = `acceptance-${randomUUID()}@example.test`;
  const invitation = (await h.client.post(api(`organizations/${data.organization.id}/invitations`), { email, role: 'TECHNICIAN' }, auth(data))).data.data;
  expect(JSON.stringify(invitation)).not.toMatch(/token|Hash/);
  const token = await mailToken(email);
  const input = { token, name: 'Synthetic Employee', password: 'placeholder-invited-password' };
  expect((await h.post('invitations/accept', input)).role).toBe('TECHNICIAN');
  await expect(h.post('invitations/accept', input)).rejects.toMatchObject({ response: { status: 409 } });
 });
 it('rejects expired invitation without creating a user', async () => {
  const { data } = await h.register();
  const token = randomBytes(48).toString('base64url');
  const email = `expired-${randomUUID()}@example.test`;
  await h.prisma.invitation.create({ data: { email, role: 'TECHNICIAN', organizationId: data.organization.id, createdById: data.membership.id, tokenHash: digest(token), expiresAt: new Date(0) } });
  await expect(h.post('invitations/accept', { token, name: 'Synthetic Expired', password: 'placeholder-expired-password' })).rejects.toBeDefined();
  expect(await h.prisma.user.findUnique({ where: { email } })).toBeNull();
 });
 it('recovers password through Mailpit and invalidates existing sessions', async () => {
  const { data, credentials } = await h.register();
  expect((await h.post('auth/forgot-password', { email: credentials.email })).accepted).toBe(true);
  const token = await mailToken(credentials.email);
  expect((await h.post('auth/reset-password', { token, password: 'placeholder-recovered-password' })).reset).toBe(true);
  await expect(h.client.get(api('auth/me'), auth(data))).rejects.toMatchObject({ response: { status: 401 } });
  await expect(h.post('auth/reset-password', { token, password: 'placeholder-recovered-password' })).rejects.toBeDefined();
 });
 it('throttles credential guessing with persisted limits', async () => {
  const email = `limited-${randomUUID()}@example.test`;
  for (let n = 0; n < 10; n++) await expect(h.post('auth/login', { email, password: 'placeholder-guess-password' })).rejects.toMatchObject({ response: { status: 401 } });
  await expect(h.post('auth/login', { email, password: 'placeholder-guess-password' })).rejects.toMatchObject({ response: { status: 429 } });
 });
 it('hydrates valid mobile credentials without exposing tokens to UI', async () => {
  const { data } = await h.register();
  const c = h.controller(data);
  expect(c.session.store.getState().status).toBe('loading');
  await c.session.bootstrap();
  expect(c.session.store.getState().status).toBe('ready');
  expect(JSON.stringify(c.session.store.getState())).not.toMatch(/Token|password|Hash/);
  await c.session.logout();
  expect(c.saved()).toBeNull();
 });
});
