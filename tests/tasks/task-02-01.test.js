import { randomUUID, createHash } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
const prisma = testClient();
const secret = process.env.JWT_ACCESS_SECRET;
const app = createApp({ prisma, logger: createLogger('silent') });
const body = () => ({ name: 'Synthetic Owner', email: `auth-${randomUUID()}@example.test`, password: 'placeholder-password-02-01', organizationName: `Synthetic ${randomUUID()}` });
const register = input => request(app).post('/api/v1/auth/register').send(input);
const me = token => request(app).get('/api/v1/auth/me').auth(token, { type: 'bearer' });
afterAll(() => prisma.$disconnect());
describe('02-01 owner identity through real HTTP and PostgreSQL', () => {
 it('registers owner, hashes credentials and allows login/me', async () => {
  const input = body();
  const result = await register(input);
  expect(result.status).toBe(201);
  const data = result.body.data;
  expect(data.membership.role).toBe('OWNER');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: data.user.id } });
  expect(user.passwordHash.startsWith('$argon2id$')).toBe(true);
  expect(await argon2.verify(user.passwordHash, input.password)).toBe(true);
  expect(JSON.stringify(result.body)).not.toContain(input.password);
  expect(data.user).not.toHaveProperty('passwordHash');
  const session = await prisma.session.findFirstOrThrow({ where: { membershipId: data.membership.id } });
  expect(session.refreshTokenHash).toBe(createHash('sha256').update(data.refreshToken).digest('hex'));
  expect(session.refreshTokenHash).not.toBe(data.refreshToken);
  expect((await me(data.accessToken)).body.data.user.id).toBe(data.user.id);
  const login = await request(app).post('/api/v1/auth/login').send({ email: input.email.toUpperCase(), password: input.password });
  expect(login.status).toBe(200);
  expect((await me(login.body.data.accessToken)).body.data.organization.id).toBe(data.organization.id);
 });
 it('rolls back organization on concurrent duplicate registration', async () => {
  const input = body();
  const results = await Promise.all([register(input), register(input)]);
  expect(results.map(r => r.status).sort()).toEqual([201, 409]);
  expect(await prisma.organization.count({ where: { name: input.organizationName } })).toBe(1);
  expect(await prisma.user.count({ where: { email: input.email } })).toBe(1);
 });
 it('rolls back user, membership and organization after failure inside transaction', async () => {
  const input = body();
  const failing = createApp({ prisma, logger: createLogger('silent'), jwtAccessSecret: '' });
  expect((await request(failing).post('/api/v1/auth/register').send(input)).status).toBe(500);
  expect(await prisma.user.count({ where: { email: input.email } })).toBe(0);
  expect(await prisma.organization.count({ where: { name: input.organizationName } })).toBe(0);
 });
 it('rejects wrong/unknown credentials, invalid input and forged tokens', async () => {
  const input = body();
  const registered = await register(input);
  for (const email of [input.email, body().email]) {
   const result = await request(app).post('/api/v1/auth/login').send({ email, password: 'placeholder-wrong-password' });
   expect(result.status).toBe(401);
   expect(result.body.error.code).toBe('UNAUTHORIZED');
  }
  expect((await register({ ...body(), role: 'OWNER' })).status).toBe(400);
  expect((await register({ ...body(), password: 'short' })).status).toBe(400);
  expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  expect((await me(registered.body.data.accessToken + 'forged')).status).toBe(401);
  expect((await me(registered.body.data.refreshToken)).status).toBe(401);
 });
 it('isolates two organizations and never trusts tenant or role supplied by caller', async () => {
  const first = (await register(body())).body.data;
  const other = (await register(body())).body.data;
  const result = await request(app).get(`/api/v1/auth/me?organizationId=${other.organization.id}`).set('X-Organization-Id', other.organization.id).auth(first.accessToken, { type: 'bearer' });
  expect(result.body.data.organization.id).toBe(first.organization.id);
  expect((await request(app).get(`/api/v1/organizations/${other.organization.id}`).auth(first.accessToken, { type: 'bearer' })).status).toBe(404);
  expect((await request(app).get(`/api/v1/organizations/${first.organization.id}`).auth(first.accessToken, { type: 'bearer' })).status).toBe(200);
  expect((await request(app).post('/api/v1/auth/login').send({ email: first.user.email, password: 'placeholder-password-02-01', organizationId: other.organization.id })).status).toBe(400);
  for (const role of ['ADMINISTRATOR', 'TECHNICIAN']) {
   await prisma.organizationMember.update({ where: { id: first.membership.id }, data: { role } });
   expect((await me(first.accessToken)).body.data.membership.role).toBe(role);
  }
  await prisma.organizationMember.update({ where: { id: first.membership.id }, data: { active: false } });
  expect((await me(first.accessToken)).status).toBe(401);
 });
 it('checks session revocation/expiry and JWT expiry against persisted identity', async () => {
  const data = (await register(body())).body.data;
  const claims = jwt.verify(data.accessToken, secret);
  const expired = jwt.sign({ sid: claims.sid, type: 'access' }, secret, { algorithm: 'HS256', issuer: 'ustadesk', audience: 'ustadesk-api', subject: data.user.id, expiresIn: -1 });
  expect((await me(expired)).status).toBe(401);
  await prisma.session.update({ where: { id: claims.sid }, data: { expiresAt: new Date(0) } });
  expect((await me(data.accessToken)).status).toBe(401);
  await prisma.session.update({ where: { id: claims.sid }, data: { expiresAt: new Date(Date.now() + 60000), revokedAt: new Date() } });
  expect((await me(data.accessToken)).status).toBe(401);
 });
});
