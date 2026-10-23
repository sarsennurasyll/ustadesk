import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import request from 'supertest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { createLogger } from '../../services/api/src/logger.js';
import { consumeAuthLimit } from '../../services/api/src/modules/auth/rate-limit.js';
let h;
beforeAll(async () => {
 const previous = process.env.TEST_DATABASE_URL, url = isolatedTestUrl(previous);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 try { h = await repairHarness(); } finally { process.env.TEST_DATABASE_URL = previous; }
});
afterAll(async () => h?.close());

it('enforces tenant and live role policy for reads, nested relations and writes without changing foreign data', async () => {
 const order = (await h.create()).body.data;
 for (const suffix of ['', '/finances', '/diagnostics', '/attachments']) {
  expect((await h.call(h.foreign, 'get', '/repairs/' + order.id + suffix)).status).toBe(404);
 }
 expect((await h.call(h.foreign, 'patch', '/customers/' + h.customer.id, { name: 'Synthetic attack' })).status).toBe(404);
 expect((await h.prisma.customer.findUnique({ where: { id: h.customer.id } })).name).toBe(h.customer.name);
 expect((await h.call(h.actor, 'post', '/customers', { name: 'Synthetic forged tenant', phone: '+442012345679', organizationId: h.foreign.organization.id })).status).toBe(400);
 expect((await h.call(h.technician, 'get', '/customers')).status).toBe(403);
 expect((await h.call(h.technician, 'get', '/repairs/' + order.id)).status).toBe(404);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 expect((await h.call(h.technician, 'get', '/customers')).status).toBe(200);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'TECHNICIAN' } });
 expect((await h.call(h.technician, 'get', '/customers')).status).toBe(403);
});

it('rotates refresh, commits reuse revocation and rejects access and refresh after explicit logout', async () => {
 const login = async () => (await h.call(null, 'post', '/auth/login', { email: h.actor.user.email, password: 'placeholder-crm-password' })).body.data;
 const first = await login();
 const rotated = await h.call(null, 'post', '/auth/refresh', { refreshToken: first.refreshToken });
 expect(rotated.status).toBe(200);
 expect(rotated.body.data.refreshToken).not.toBe(first.refreshToken);
 expect((await h.call(null, 'post', '/auth/refresh', { refreshToken: first.refreshToken })).status).toBe(401);
 expect((await h.call(rotated.body.data, 'get', '/auth/me')).status).toBe(401);
 expect((await h.call(null, 'post', '/auth/refresh', { refreshToken: rotated.body.data.refreshToken })).status).toBe(401);
 const next = await login();
 expect((await h.call(next, 'post', '/auth/logout', {})).status).toBe(200);
 expect((await h.call(next, 'get', '/customers')).status).toBe(401);
 expect((await h.call(null, 'post', '/auth/refresh', { refreshToken: next.refreshToken })).status).toBe(401);
});

it('treats SQL and markup payloads as data and constrains public responses and revoked capabilities', async () => {
 const payload = "<img src=x onerror=alert(1)> ' OR 1=1 --";
 const created = await h.call(h.actor, 'post', '/customers', { name: payload, phone: '+442012345679' });
 expect(created.status).toBe(201);
 const found = await h.call(h.actor, 'get', '/customers?search=' + encodeURIComponent(payload));
 expect(found.status).toBe(200);
 expect(found.body.data.items.map(row => row.id)).toEqual([created.body.data.id]);
 expect((await h.call(h.foreign, 'get', '/customers?search=' + encodeURIComponent(payload))).body.data.items).toEqual([]);
 const html = renderToStaticMarkup(createElement('p', null, created.body.data.name));
 expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
 const createdOrder = await h.create({ reportedIssue: 'Synthetic private note' });
 expect(createdOrder.status).toBe(201);
 const order = createdOrder.body.data;
 const issued = await h.call(h.actor, 'post', '/repairs/' + order.id + '/tracking-links', {});
 expect(issued.status).toBe(201);
 const token = issued.body.data.token;
 const view = await h.call(null, 'get', '/public/tracking/' + token);
 expect(Object.keys(view.body.data).sort()).toEqual(['device', 'orderNumber', 'status']);
 expect(view.text).not.toContain('Synthetic private note');
 expect((await h.call(null, 'post', '/payments', { repairOrderId: order.id, amountMinor: 1, method: 'CASH' }).set('X-Approval-Token', token).set('Idempotency-Key', randomUUID())).status).toBe(401);
 expect((await h.call(h.actor, 'delete', '/repairs/' + order.id + '/tracking-links/' + token)).status).toBe(204);
 expect((await h.call(null, 'get', '/public/tracking/' + token)).status).toBe(404);
});

it('bounds persisted abuse across API instances and does not trust forwarded client IPs', async () => {
 const email = 'security-' + randomUUID() + '@example.test';
 for (let i = 0; i < 10; i++) {
  expect((await h.call(null, 'post', '/auth/login', { email, password: 'placeholder-invalid-password' }).set('X-Forwarded-For', '192.0.2.' + i)).status).toBe(401);
 }
 expect((await h.call(null, 'post', '/auth/login', { email, password: 'placeholder-invalid-password' }, h.restart(h.prisma)).set('X-Forwarded-For', '192.0.2.100')).status).toBe(429);
 const identity = randomUUID();
 await consumeAuthLimit(h.prisma, 'security-test', identity, 1);
 await expect(consumeAuthLimit(h.prisma, 'security-test', identity, 1)).rejects.toMatchObject({ status: 429 });
});

it('returns non-cacheable nosniff responses and grants no cross-origin browser access even on errors or preflight', async () => {
 for (const path of ['/health', '/missing', '/api/v1/auth/me']) {
  const res = await request(h.app).get(path).set('Origin', 'https://attacker.example.test');
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
  expect(res.headers['cache-control']).toBe('no-store');
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['referrer-policy']).toBe('no-referrer');
  expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
 }
 const preflight = await request(h.app).options('/api/v1/auth/login').set('Origin', 'https://attacker.example.test').set('Access-Control-Request-Method', 'POST').set('Access-Control-Request-Headers', 'authorization');
 expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
 const invalid = await request(h.app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"password":"placeholder-malformed"');
 expect(invalid.status).toBe(400); expect(invalid.text).not.toContain('placeholder-malformed');
 expect(invalid.headers['x-content-type-options']).toBe('nosniff');
});

it('redacts credential fields and approval headers in real Pino output', () => {
 let output = '';
 const sink = new Writable({ write(chunk, encoding, done) { output += chunk.toString(); done(); } });
 const logger = createLogger('info', sink);
 const secret = 'placeholder-security-log-secret';
 logger.info({ password: secret, accessToken: secret, refreshToken: secret, JWT_ACCESS_SECRET: secret, S3_SECRET_ACCESS_KEY: secret, SMTP_PASSWORD: secret, req: { headers: { authorization: secret, cookie: secret, 'x-approval-token': secret } }, user: { passwordHash: secret }, code: 'SECURITY_TEST' });
 expect(output).not.toContain(secret);
 const record = JSON.parse(output);
 expect(record.code).toBe('SECURITY_TEST');
 expect(record.req.headers['x-approval-token']).toBe('[REDACTED]');
 expect(record.JWT_ACCESS_SECRET).toBe('[REDACTED]');
 expect(record.user.passwordHash).toBe('[REDACTED]');
});
