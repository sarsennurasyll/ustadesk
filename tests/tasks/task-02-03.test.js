import { randomUUID, createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
import { AuthError } from '../../services/api/src/modules/auth/service.js';
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
const password = 'placeholder-invitation-password';
const email = () => `roles-${randomUUID()}@example.test`;
const call = (actor, method, path, body, target = app) => {
 const req = request(target)[method](`/api/v1${path}`);
 if (actor) req.auth(actor.accessToken, { type: 'bearer' });
 return body === undefined ? req : req.send(body);
};
async function owner() {
 const result = await call(null, 'post', '/auth/register', { name: 'Synthetic Role Owner', email: email(), password, organizationName: 'Synthetic Roles' });
 expect(result.status).toBe(201);
 return result.body.data;
}
async function deliveredToken(recipient) {
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit required');
 const search = await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${recipient}`), origin));
 expect(search.status).toBe(200);
 const messages = await search.json();
 expect(messages.messages.length).toBeGreaterThan(0);
 const message = await (await fetch(new URL(`/api/v1/message/${messages.messages[0].ID}`, origin))).json();
 expect(message.Subject).toBe('UstaDesk employee invitation');
 const token = message.Text.match(/[A-Za-z0-9_-]{64}/)?.[0];
 expect(token).toHaveLength(64);
 return token;
}
async function invite(actor, recipient = email(), role = 'TECHNICIAN') {
 const result = await call(actor, 'post', `/organizations/${actor.organization.id}/invitations`, { email: recipient, role });
 expect(result.status).toBe(201);
 expect(result.body.data).not.toHaveProperty('tokenHash');
 expect(result.body.data).not.toHaveProperty('token');
 return { ...result.body.data, token: await deliveredToken(recipient) };
}
async function employee(actor, role = 'TECHNICIAN') {
 const invitation = await invite(actor, email(), role);
 const accepted = await call(null, 'post', '/invitations/accept', { token: invitation.token, name: 'Synthetic Employee', password });
 expect(accepted.status).toBe(200);
 const login = await call(null, 'post', '/auth/login', { email: invitation.email, password });
 expect(login.status).toBe(200);
 return login.body.data;
}
afterAll(() => prisma.$disconnect());
describe('02-03 real HTTP/PostgreSQL organization policies and Mailpit invitations', () => {
 it('onboards an invited new employee without another organization; persists only a digest', async () => {
  const actor = await owner();
  const invitation = await invite(actor, email(), 'ADMINISTRATOR');
  const stored = await prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
  expect(stored.tokenHash).toBe(createHash('sha256').update(invitation.token).digest('hex'));
  expect(stored.expiresAt.getTime() - stored.createdAt.getTime()).toBeGreaterThan(86300000);
  const result = await call(null, 'post', '/invitations/accept', { token: invitation.token, name: 'Synthetic Admin', password });
  expect(result.status).toBe(200);
  expect(result.body.data.role).toBe('ADMINISTRATOR');
  expect(result.body.data.user.email).toBe(invitation.email);
  expect(JSON.stringify(result.body)).not.toMatch(/passwordHash|tokenHash|password/);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: invitation.email } });
  expect(await argon2.verify(user.passwordHash, password)).toBe(true);
  expect(await prisma.organizationMember.count({ where: { userId: user.id } })).toBe(1);
  expect((await call(null, 'post', '/invitations/accept', { token: invitation.token, name: 'Replay', password })).status).toBe(409);
  expect((await call(null, 'post', '/auth/login', { email: invitation.email, password })).body.data.organization.id).toBe(actor.organization.id);
 });
 it('enforces role and IDOR matrix across settings, employees and invitations in two organizations', async () => {
  const actor = await owner();
  const foreign = await owner();
  const target = await employee(actor);
  const foreignInvite = await invite(foreign);
  for (const role of ['OWNER', 'ADMINISTRATOR', 'TECHNICIAN']) {
   await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { role } });
   const base = `/organizations/${actor.organization.id}`;
   expect((await call(actor, 'get', base + '/settings')).status).toBe(200);
   expect((await call(actor, 'get', base + '/members?pageSize=1')).status).toBe(role === 'TECHNICIAN' ? 403 : 200);
   expect((await call(actor, 'patch', base + '/settings', { locale: 'kk', timeZone: 'Asia/Almaty' })).status).toBe(role === 'OWNER' ? 200 : 403);
   expect((await call(actor, 'patch', base + `/members/${target.membership.id}`, { role: 'ADMINISTRATOR' })).status).toBe(role === 'OWNER' ? 200 : 403);
   expect((await call(actor, 'post', base + '/invitations', { email: email(), role: 'TECHNICIAN' })).status).toBe(role === 'OWNER' ? 201 : 403);
   for (const [method, suffix, body] of [
    ['get', '/settings'], ['get', '/members'], ['patch', '/settings', { locale: 'en', timeZone: 'Asia/Almaty' }],
    ['post', '/invitations', { email: email(), role: 'TECHNICIAN' }],
    ['patch', `/members/${foreign.membership.id}`, { active: false }], ['delete', `/invitations/${foreignInvite.id}`],
   ]) expect((await call(actor, method, `/organizations/${foreign.organization.id}${suffix}`, body)).status).toBe(404);
   expect((await call(actor, 'patch', base + `/members/${foreign.membership.id}`, { active: false })).status).toBe(role === 'OWNER' ? 404 : 403);
   expect((await call(actor, 'delete', base + `/invitations/${foreignInvite.id}`)).status).toBe(role === 'OWNER' ? 404 : 403);
  }
  expect((await prisma.organizationMember.findUniqueOrThrow({ where: { id: foreign.membership.id } })).active).toBe(true);
  expect((await prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId: foreign.organization.id } })).locale).toBe('ru');
  expect((await prisma.invitation.findUniqueOrThrow({ where: { id: foreignInvite.id } })).revokedAt).toBeNull();
  expect((await call(foreign, 'get', `/organizations/${foreign.organization.id}/members`)).body.data.pagination.total).toBe(1);
 });
 it('accepts existing account only with matching authentication and switches only to active membership', async () => {
  const actor = await owner();
  const recipient = await owner();
  const stranger = await owner();
  const invitation = await invite(actor, recipient.user.email);
  expect((await call(stranger, 'post', '/invitations/accept', { token: invitation.token })).status).toBe(403);
  // Knowing the emailed token alone cannot take over an existing account.
  expect((await call(null, 'post', '/invitations/accept', { token: invitation.token, name: 'Takeover', password })).status).toBe(409);
  expect((await prisma.invitation.findUniqueOrThrow({ where: { id: invitation.id } })).consumedAt).toBeNull();
  expect((await call(recipient, 'post', '/auth/switch-organization', { organizationId: actor.organization.id })).status).toBe(404);
  expect((await call(recipient, 'post', '/invitations/accept', { token: invitation.token })).status).toBe(200);
  const listed = await call(recipient, 'get', '/auth/organizations');
  expect(listed.body.data.pagination.total).toBe(2);
  expect(listed.body.data.items.map(item => item.organization.id).sort()).toEqual([actor.organization.id, recipient.organization.id].sort());
  expect((await call(recipient, 'get', `/auth/me?organizationId=${actor.organization.id}`)).body.data.organization.id).toBe(recipient.organization.id);
  const switched = await call(recipient, 'post', '/auth/switch-organization', { organizationId: actor.organization.id });
  expect(switched.status).toBe(200);
  expect(switched.body.data.membership.role).toBe('TECHNICIAN');
  expect((await call(recipient, 'get', '/auth/me')).status).toBe(401);
  expect((await call(null, 'post', '/auth/refresh', { refreshToken: recipient.refreshToken })).status).toBe(401);
  expect((await call(switched.body.data, 'get', '/auth/me')).body.data.organization.id).toBe(actor.organization.id);
  expect((await call(switched.body.data, 'post', '/auth/switch-organization', { organizationId: stranger.organization.id })).status).toBe(404);
 });
 it('rejects expiry/revocation/supersession and concurrently consumes an invitation only once', async () => {
  const actor = await owner();
  const recipient = await owner();
  const expired = await invite(actor);
  await prisma.invitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(0) } });
  expect((await call(null, 'post', '/invitations/accept', { token: expired.token, name: 'Expired', password })).status).toBe(409);
  const revoked = await invite(actor);
  expect((await call(actor, 'delete', `/organizations/${actor.organization.id}/invitations/${revoked.id}`)).status).toBe(200);
  expect((await call(null, 'post', '/invitations/accept', { token: revoked.token, name: 'Revoked', password })).status).toBe(409);
  const old = await invite(actor, recipient.user.email);
  const newer = await invite(actor, recipient.user.email);
  expect((await call(recipient, 'post', '/invitations/accept', { token: old.token })).status).toBe(409);
  const results = await Promise.all([call(recipient, 'post', '/invitations/accept', { token: newer.token }), call(recipient, 'post', '/invitations/accept', { token: newer.token })]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await prisma.organizationMember.count({ where: { organizationId: actor.organization.id, userId: recipient.user.id } })).toBe(1);
  expect((await call(actor, 'post', `/organizations/${actor.organization.id}/invitations`, { email: recipient.user.email, role: 'TECHNICIAN' })).status).toBe(409);
 });
 it('protects owners and immediately enforces changed roles and deactivation, including old sessions', async () => {
  const actor = await owner();
  const member = await employee(actor, 'ADMINISTRATOR');
  const base = `/organizations/${actor.organization.id}`;
  expect((await call(actor, 'patch', base + `/members/${actor.membership.id}`, { active: false })).status).toBe(403);
  expect((await call(actor, 'patch', base + `/members/${member.membership.id}`, { role: 'TECHNICIAN' })).status).toBe(200);
  expect((await call(member, 'get', base + '/members')).status).toBe(403);
  expect((await call(actor, 'patch', base + `/members/${member.membership.id}`, { active: false })).status).toBe(200);
  expect((await call(member, 'get', '/auth/me')).status).toBe(401);
  expect((await call(null, 'post', '/auth/refresh', { refreshToken: member.refreshToken })).status).toBe(401);
  expect((await call(actor, 'patch', base + `/members/${member.membership.id}`, { active: true })).status).toBe(200);
  expect((await call(member, 'get', '/auth/me')).status).toBe(401);
 });
 it('whitelists writes and pagination, persists all locales, and rejects unauthenticated access', async () => {
  const actor = await owner();
  const base = `/organizations/${actor.organization.id}`;
  for (const locale of ['ru', 'kk', 'en']) {
   expect((await call(actor, 'patch', base + '/settings', { locale, timeZone: 'Asia/Almaty' })).body.data.locale).toBe(locale);
   expect((await prisma.organizationSettings.findUniqueOrThrow({ where: { organizationId: actor.organization.id } })).locale).toBe(locale);
  }
  for (const [path, body] of [[base + '/settings', { locale: 'en', timeZone: 'Asia/Almaty', organizationId: randomUUID() }], [base + `/members/${actor.membership.id}`, { role: 'OWNER' }], [base + `/members/${actor.membership.id}`, {}]]) expect((await call(actor, 'patch', path, body)).status).toBe(400);
  expect((await call(actor, 'post', base + '/invitations', { email: email(), role: 'OWNER' })).status).toBe(400);
  expect((await call(actor, 'get', base + '/members?pageSize=101')).status).toBe(400);
  expect((await call(actor, 'get', '/auth/organizations?organizationId=' + randomUUID())).status).toBe(400);
  expect((await call(null, 'get', base + '/settings')).status).toBe(401);
  expect((await call(null, 'post', '/invitations/accept', { token: 'malformed' })).status).toBe(400);
 });
 it('fails honestly for unconfigured/failed local delivery and invalidates an undelivered token', async () => {
  const actor = await owner();
  const base = `/organizations/${actor.organization.id}/invitations`;
  const unconfigured = createApp({ prisma, logger: createLogger('silent'), invitationMailer: { configured: false } });
  expect((await call(actor, 'post', base, { email: email(), role: 'TECHNICIAN' }, unconfigured)).status).toBe(503);
  const recipient = email();
  const failing = createApp({ prisma, logger: createLogger('silent'), invitationMailer: { configured: true, async sendInvitation() { throw new AuthError(503, 'MAIL_UNAVAILABLE', 'Local mail unavailable'); } } });
  expect((await call(actor, 'post', base, { email: recipient, role: 'TECHNICIAN' }, failing)).status).toBe(503);
  expect((await prisma.invitation.findFirstOrThrow({ where: { email: recipient } })).revokedAt).not.toBeNull();
 });
 it('enforces composite tenant ownership of invitation creator in PostgreSQL', async () => {
  const actor = await owner();
  const other = await owner();
  await expect(prisma.invitation.create({ data: { organizationId: actor.organization.id, createdById: other.membership.id, email: email(), role: 'TECHNICIAN', tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60000) } })).rejects.toMatchObject({ code: 'P2003' });
 });
});
