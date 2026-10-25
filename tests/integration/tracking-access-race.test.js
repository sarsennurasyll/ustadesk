import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';

let h, url, passwordHash, image, proxy, endpoint;
const clients = new Set(), pauses = [], writes = ['ISSUE', 'REVOKE', 'PHOTO', 'DOCUMENT'];
const gate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
beforeAll(async () => {
 endpoint = process.env.S3_ENDPOINT; const upstream = new URL(endpoint);
 expect(['127.0.0.1', 'localhost', '[::1]']).toContain(upstream.hostname); expect(upstream.protocol).toBe('http:');
 // Forward real signed S3 requests unchanged; only delay selected successful responses.
 proxy = http.createServer((req, res) => {
  const call = http.request({ hostname: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers: { ...req.headers, connection: 'close' } }, response => {
   const pause = pauses.find(row => !row.used && row.match(req) && response.statusCode >= 200 && response.statusCode < 300);
   const forward = () => { res.writeHead(response.statusCode, response.headers); response.pipe(res); };
   response.on('error', () => res.destroy());
   if (pause) { pause.used = true; pause.key = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).split('/').slice(2).join('/'); pause.entered.release(); pause.resume.promise.then(forward); }
   else forward();
  });
  call.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(call);
 });
 await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve)); process.env.S3_ENDPOINT = 'http://127.0.0.1:' + proxy.address().port;

});
afterAll(async () => {
 for (const pause of pauses) pause.resume.release();
 if (proxy) { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)); }
 process.env.S3_ENDPOINT = endpoint;
});
async function boot() {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
 image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
}
async function finish() { await Promise.all([...clients].map(db => db.$disconnect())); clients.clear(); await h?.close(); }
function pauseStorage(kind) {
 const pause = { entered: gate(), resume: gate(), used: false, match: req => req.method === 'GET' && req.url.includes(kind === 'photos' ? '/repairs/' : '/documents/') };
 pauses.push(pause); return pause;
}
async function client({ connections = 2, snapshot = false } = {}) {
 const value = new URL(url); value.searchParams.set('connection_limit', String(connections));
 const errors = [], db = new PrismaClient({ datasources: { db: { url: value.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) { try { return await query(args); } catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; } },
 } }); clients.add(db);
 const name = 'tracking-race-' + randomUUID(), pids = new Set(), ready = gate();
 await Promise.all(Array.from({ length: connections }, () => db.$transaction(async tx => {
  await tx.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
  if (snapshot) await tx.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
  const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`; pids.add(pid);
  if (pids.size === connections) ready.release(); await ready.promise;
 })));
 expect(pids.size).toBe(connections); return { db, name, errors };
}
async function close(...rows) { await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); })); }
const root = f => `/repairs/${f.order.id}/tracking-links`;
const visibility = (f, visible, actor = h.actor) => h.call(actor, 'patch', `/repairs/${f.order.id}/portal-files/${f.kind}/${f.item.id}`, { visible });
async function file(order, kind) {
 const result = kind === 'photos'
  ? await h.call(h.actor, 'post', `/repairs/${order.id}/attachments?requestId=${randomUUID()}`, image).set('Content-Type', 'image/png')
  : await h.call(h.actor, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE', locale: 'ru', requestId: randomUUID() });
 expect(result.status).toBe(201); return result.body.data;
}
async function fixture(kind) {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic tracking actor', email: 'tracking-race-' + randomUUID() + '@example.test', passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'ADMINISTRATOR' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(login.status).toBe(200);
 const created = await h.create(); expect(created.status).toBe(201); const f = { kind, order: created.body.data, member, actor: login.body.data };
 if (kind === 'REVOKE') { const issued = await h.call(h.actor, 'post', root(f), {}); expect(issued.status).toBe(201); f.token = issued.body.data.token; }
 if (kind === 'PHOTO' || kind === 'DOCUMENT') f.item = await file(f.order, kind === 'PHOTO' ? 'photos' : 'documents');
 return f;
}
const send = (f, db) => f.kind === 'ISSUE' ? h.call(f.actor, 'post', root(f), {}, h.restart(db ?? h.prisma))
 : f.kind === 'REVOKE' ? h.call(f.actor, 'delete', root(f) + '/' + f.token, undefined, h.restart(db ?? h.prisma))
  : h.call(f.actor, 'patch', `/repairs/${f.order.id}/portal-files/${f.kind === 'PHOTO' ? 'photos' : 'documents'}/${f.item.id}`, { visible: true }, h.restart(db ?? h.prisma));
async function state(f) {
 const where = { repairOrderId: f.order.id };
 return { tokens: await h.prisma.publicTrackingToken.count({ where }), revoked: await h.prisma.publicTrackingToken.count({ where: { ...where, revokedAt: { not: null } } }),
  visiblePhotos: await h.prisma.attachment.count({ where: { ...where, customerVisible: true } }), visibleDocuments: await h.prisma.document.count({ where: { ...where, customerVisible: true } }),
  audit: await h.prisma.auditLog.count({ where: { ...where, actorId: f.member.id } }) };
}
async function change(f, mode) {
 if (mode === 'logout') return h.call(f.actor, 'post', '/auth/logout', {});
 return h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' });
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this tracking writer to wait on its domain or FK lock');
}
function denied(response, status, errors) {
 expect({ status: response.status, errors, privatePayload: Buffer.isBuffer(response.body) || response.body.data !== undefined }).toEqual({ status, errors: [], privatePayload: false });
 expect(response.body.error.code).toBe(status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'NOT_FOUND');
}
async function race(kind, mode, snapshot = false) {
 const f = await fixture(kind), before = await state(f), holder = await client(), writer = await client({ snapshot }); const entered = gate(), resume = gate(); let holding, pending;
 const db = holder.db.$extends({ query: { repairWork: { async create({ args, query }) { const row = await query(args); if (args.data.repairOrderId === f.order.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  holding = h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { kind: 'NOTE', description: 'Synthetic tracking lock holder' }, h.restart(db)).then(r => r);
  await Promise.race([entered.promise, holding.then(() => { throw new Error('Tracking holder ended before barrier'); })]);
  pending = send(f, writer.db).then(r => r); await blocked(writer.name); expect((await change(f, mode)).status).toBe(200);
  resume.release(); expect((await holding).status).toBe(201);
  const result = await pending;
  expect({ status: result.status, errors: writer.errors, state: await state(f) }).toEqual({ status: mode === 'downgrade' ? 403 : 401, errors: [], state: before });
  denied(result, mode === 'downgrade' ? 403 : 401, writer.errors);
 } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
}
describe('staff tracking writes on an isolated schema', () => {
 beforeAll(boot); afterAll(finish);
 it.each(writes)('keeps authorized %s and its retry policy working on one connection', async kind => {
  const f = await fixture(kind), writer = await client({ connections: 1 });
  try {
   const before = await state(f), first = await send(f, writer.db), second = await send(f, writer.db);
   expect({ first: first.status, second: second.status, errors: writer.errors }).toEqual({ first: kind === 'ISSUE' ? 201 : kind === 'REVOKE' ? 204 : 200, second: kind === 'ISSUE' ? 201 : kind === 'REVOKE' ? 204 : 200, errors: [] });
   const after = await state(f); expect(after.audit - before.audit).toBe(kind === 'REVOKE' ? 1 : 2);
   if (kind === 'ISSUE') { expect(first.body.data.token).not.toBe(second.body.data.token); expect(after.tokens).toBe(before.tokens + 2); }
   if (kind === 'REVOKE') expect(after.revoked).toBe(1);
   if (kind === 'PHOTO') expect(after.visiblePhotos).toBe(1);
   if (kind === 'DOCUMENT') expect(after.visibleDocuments).toBe(1);
  } finally { await close(writer); }
 }, 15000);
 it.each(writes)('denies foreign %s with one connection and unchanged data', async kind => {
  const f = await fixture(kind), before = await state(f), writer = await client({ connections: 1 }); f.actor = h.foreign;
  try { denied(await send(f, writer.db), 404, writer.errors); expect(await state(f)).toEqual(before); } finally { await close(writer); }
 }, 15000);
 it.each(writes)('denies queued %s after logout with no persisted effect', async kind => { await race(kind, 'logout'); }, 15000);
 it.each(writes)('denies queued %s after deactivation with no persisted effect', async kind => { await race(kind, 'inactive'); }, 15000);
 it.each(writes)('denies queued %s after downgrade with no persisted effect', async kind => { await race(kind, 'downgrade'); }, 15000);
 it.each(writes)('denies snapshot %s after downgrade without SQL errors', async kind => { await race(kind, 'downgrade', true); }, 15000);
 it('requires a live session for the losing concurrent revoke receipt', async () => {
  const f = await fixture('REVOKE'), before = await state(f), holder = await client(), writer = await client(); const entered = gate(), resume = gate(); let holding, pending;
  const db = holder.db.$extends({ query: { publicTrackingToken: { async updateMany({ args, query }) { const row = await query(args); if (args.where.revokedAt === null) { entered.release(); await resume.promise; } return row; } } } });
  try {
   holding = h.call(h.actor, 'delete', root(f) + '/' + f.token, undefined, h.restart(db)).then(r => r);
   await Promise.race([entered.promise, holding.then(() => { throw new Error('Revoke holder ended before barrier'); })]);
   pending = send(f, writer.db).then(r => r); await blocked(writer.name); expect((await change(f, 'logout')).status).toBe(200);
   resume.release(); expect((await holding).status).toBe(204); denied(await pending, 401, writer.errors); expect(await state(f)).toEqual({ ...before, revoked: 1 });
  } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
 }, 15000);
});

async function publicFixture(kind) {
 const created = await h.create(); expect(created.status).toBe(201); const f = { kind, order: created.body.data };
 const issued = await h.call(h.actor, 'post', root(f), { expiresInDays: 1 }); expect(issued.status).toBe(201); f.token = issued.body.data.token;
 f.item = await file(f.order, kind); expect((await visibility(f, true)).status).toBe(200); return f;
}
const portal = (f, suffix = '', db) => h.call(null, 'get', '/public/tracking/' + f.token + '/portal' + suffix, undefined, db ? h.restart(db) : undefined);
async function invalidate(f, mode) {
 if (mode === 'revoke') expect((await h.call(h.actor, 'delete', root(f) + '/' + f.token)).status).toBe(204);
 else if (mode === 'hide') expect((await visibility(f, false)).status).toBe(200);
 else if (mode === 'photo-revoke') expect((await h.call(h.actor, 'delete', `/repairs/${f.order.id}/attachments/${f.item.id}`)).status).toBe(200);
 else {
  await h.prisma.publicTrackingToken.update({ where: { tokenHash: createHash('sha256').update(f.token).digest('hex') }, data: mode === 'expire' ? { expiresAt: new Date(Date.now() - 1000) } : { scope: 'APPROVAL' } });
 }
}
async function publicState(f) {
 return { reads: await h.prisma.auditLog.count({ where: { repairOrderId: f.order.id, action: 'DOCUMENT_DOWNLOADED' } }), decisions: await h.prisma.customerApproval.count({ where: { repairOrderId: f.order.id, decidedAt: { not: null } } }) };
}
async function storageRace(kind, mode) {
 const f = await publicFixture(kind), before = await publicState(f), pause = pauseStorage(kind); let pending;
 try {
  pending = portal(f, '/' + kind + '/' + f.item.id).then(r => r);
  await Promise.race([pause.entered.promise, pending.then(r => { throw new Error('Real S3 GET ended before portal barrier: ' + r.status); })]);
  if (mode) await invalidate(f, mode); pause.resume.release(); const result = await pending;
  if (mode) denied(result, 404, []);
  else {
   expect(result.status).toBe(200); expect(Buffer.isBuffer(result.body)).toBe(true);
   if (kind === 'documents') expect(result.body.subarray(0, 5).toString()).toBe('%PDF-');
   else expect((await sharp(result.body).metadata()).format).toBe('jpeg');
  }
  expect(result.headers['cache-control']).toBe('no-store'); expect(result.headers['referrer-policy']).toBe('no-referrer'); expect(await publicState(f)).toEqual(before);
 } finally { pause.resume.release(); await Promise.allSettled([pending].filter(Boolean)); }
}
describe('public portal release on a separate additive schema without bypassing the limiter', () => {
 beforeAll(boot); afterAll(finish);
 it.each(['photos', 'documents'])('does not release %s after link revocation during S3 GET', async kind => { await storageRace(kind, 'revoke'); }, 15000);
 it.each(['photos', 'documents'])('does not release %s after link expiry during S3 GET', async kind => { await storageRace(kind, 'expire'); }, 15000);
 it.each(['photos', 'documents'])('does not release %s after opt-out during S3 GET', async kind => { await storageRace(kind, 'hide'); }, 15000);
 it.each(['photos', 'documents'])('does not release %s after capability scope changes during S3 GET', async kind => { await storageRace(kind, 'scope'); }, 15000);
 it('does not release a logically revoked photo after its S3 GET', async () => { await storageRace('photos', 'photo-revoke'); }, 15000);
 it.each(['photos', 'documents'])('keeps authorized delayed %s readable without staff sessions or consent writes', async kind => { await storageRace(kind); }, 15000);
 it.each([['list', 'revoke'], ['list', 'expire'], ['details', 'revoke'], ['details', 'expire']])('does not release delayed portal %s data after %s', async (kind, mode) => {
  const f = await publicFixture('documents'), before = await publicState(f), writer = await client({ connections: 1 }), entered = gate(), resume = gate(); let pending;
  const db = writer.db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
   const row = await query(args);
   if (operation === 'findMany' && args.where.repairOrderId === f.order.id && model === (kind === 'list' ? 'Document' : 'RepairStatusHistory')) { entered.release(); await resume.promise; }
   return row;
  } } });
  try {
   pending = portal(f, kind === 'list' ? '' : '/details', db).then(r => r);
   await Promise.race([entered.promise, pending.then(r => { throw new Error('Portal query ended before data barrier: ' + r.status); })]);
   await invalidate(f, mode); resume.release(); denied(await pending, 404, writer.errors); expect(await publicState(f)).toEqual(before);
  } finally { resume.release(); await Promise.allSettled([pending].filter(Boolean)); await close(writer); }
 }, 15000);
 it.each(['photos', 'documents'])('does not bind a valid capability to another order %s', async kind => {
  const a = await publicFixture(kind), b = await publicFixture(kind); denied(await portal(a, '/' + kind + '/' + b.item.id), 404, []);
  expect((await portal(b, '/' + kind + '/' + b.item.id)).status).toBe(200); expect((await publicState(b)).decisions).toBe(0);
 }, 15000);
 it.each([null, 'revoke', 'hide'])('checks current publication before disclosing PDF integrity failure after %s', async mode => {
  const f = await publicFixture('documents'), row = await h.prisma.document.findUniqueOrThrow({ where: { id: f.item.id } });
  // Corrupt only this synthetic fixture's bytes to exercise the real integrity guard.
  await createStorage().putPdf(row.storageKey, Buffer.from('%PDF-synthetic-corruption'));
  const pause = pauseStorage('documents'); let pending;
  try {
   pending = portal(f, '/documents/' + f.item.id).then(r => r);
   await Promise.race([pause.entered.promise, pending.then(r => { throw new Error('Integrity GET ended before barrier: ' + r.status); })]);
   if (mode) await invalidate(f, mode); pause.resume.release(); const response = await pending;
   if (mode) denied(response, 404, []);
   else { expect(response.status).toBe(503); expect(response.body.error.code).toBe('DOCUMENT_UNAVAILABLE'); expect(response.body.data).toBeUndefined(); }
   expect(Buffer.isBuffer(response.body)).toBe(false); expect((await publicState(f)).decisions).toBe(0);
  } finally { pause.resume.release(); await Promise.allSettled([pending].filter(Boolean)); }
 }, 15000);
 it('rejects a tracking view whose actual expiry elapses during the lookup', async () => {
  const f = await publicFixture('photos'), writer = await client({ connections: 1 }), entered = gate(), resume = gate(); let pending;
  const tokenHash = createHash('sha256').update(f.token).digest('hex'), expiresAt = new Date(Date.now() + 500);
  await h.prisma.publicTrackingToken.update({ where: { tokenHash }, data: { expiresAt } });
  const db = writer.db.$extends({ query: { publicTrackingToken: { async findFirst({ args, query }) { const row = await query(args); if (args.where.tokenHash === tokenHash) { expect(row).not.toBeNull(); entered.release(); await resume.promise; } return row; } } } });
  try {
   pending = h.call(null, 'get', '/public/tracking/' + f.token, undefined, h.restart(db)).then(r => r);
   await Promise.race([entered.promise, pending.then(r => { throw new Error('View ended before expiry barrier: ' + r.status); })]);
   await new Promise(resolve => setTimeout(resolve, Math.max(1, expiresAt.getTime() - Date.now() + 20)));
   expect(expiresAt.getTime()).toBeLessThan(Date.now()); resume.release(); denied(await pending, 404, writer.errors); expect((await publicState(f)).decisions).toBe(0);
  } finally { resume.release(); await Promise.allSettled([pending].filter(Boolean)); await close(writer); }
 }, 15000);
});
