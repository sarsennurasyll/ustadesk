import { randomUUID } from 'node:crypto';
import http from 'node:http';
import sharp from 'sharp';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';

let h, url, passwordHash, image, proxy, endpoint;
const clients = new Set(), pauses = [], writes = ['UPLOAD', 'REVOKE', 'PDF_CREATE'];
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
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
 image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
});
afterAll(async () => {
 for (const pause of pauses) pause.resume.release();
 await Promise.all([...clients].map(db => db.$disconnect())); await h?.close();
 if (proxy) { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)); }
 process.env.S3_ENDPOINT = endpoint;
});
function pauseStorage(kind) {
 const pause = { entered: gate(), resume: gate(), used: false, match: req => kind === 'SIGN' ? req.method === 'HEAD' : kind === 'PDF_READ' ? req.method === 'GET' && req.url.includes('/documents/') : req.method === 'PUT' && req.url.includes(kind === 'UPLOAD' ? '/repairs/' : '/documents/') };
 pauses.push(pause); return pause;
}
async function client({ connections = 2, snapshot = false } = {}) {
 const value = new URL(url); value.searchParams.set('connection_limit', String(connections));
 const errors = [], db = new PrismaClient({ datasources: { db: { url: value.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) { try { return await query(args); } catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; } },
 } }); clients.add(db);
 const name = 'file-race-' + randomUUID(), pids = new Set(), ready = gate();
 await Promise.all(Array.from({ length: connections }, () => db.$transaction(async tx => {
  await tx.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
  if (snapshot) await tx.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
  const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`; pids.add(pid);
  if (pids.size === connections) ready.release(); await ready.promise;
 })));
 expect(pids.size).toBe(connections); return { db, name, errors };
}
async function close(...rows) { await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); })); }
async function fixture(kind, { admin = kind.startsWith('PDF') } = {}) {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic file actor', email: 'files-' + randomUUID() + '@example.test', passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'TECHNICIAN' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(login.status).toBe(200);
 const result = await h.create({ assignedMemberId: member.id }); expect(result.status).toBe(201); const order = result.body.data;
 if (admin) expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${member.id}`, { role: 'ADMINISTRATOR' })).status).toBe(200);
 const root = `/repairs/${order.id}/attachments`, input = { repairOrderId: order.id, type: 'INTAKE', locale: 'ru', requestId: randomUUID() };
 let item;
 if (['REVOKE', 'SIGN'].includes(kind)) {
  const created = await h.call(h.actor, 'post', root + '?requestId=' + randomUUID(), image).set('Content-Type', 'image/png'); expect(created.status).toBe(201); item = created.body.data;
 }
 if (kind === 'PDF_READ') { const created = await h.call(h.actor, 'post', '/documents', input); expect(created.status).toBe(201); item = created.body.data; }
 return { kind, actor: login.body.data, member, order, root, item, input, requestId: randomUUID() };
}
function send(f, db) {
 const app = h.restart(db ?? h.prisma);
 if (f.kind === 'UPLOAD') return h.call(f.actor, 'post', f.root + '?requestId=' + f.requestId, image, app).set('Content-Type', 'image/png');
 if (f.kind === 'REVOKE') return h.call(f.actor, 'delete', f.root + '/' + f.item.id, undefined, app);
 if (f.kind === 'SIGN') return h.call(f.actor, 'get', f.root + '/' + f.item.id + '/download', undefined, app);
 if (f.kind === 'PDF_READ') return h.call(f.actor, 'get', '/documents/' + f.item.id + '/download', undefined, app);
 return h.call(f.actor, 'post', '/documents', f.input, app);
}
async function state(f) {
 const where = { repairOrderId: f.order.id };
 return { assigned: (await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: f.order.id } })).assignedMemberId,
  attachments: await h.prisma.attachment.count({ where }), revoked: await h.prisma.attachment.count({ where: { ...where, revokedAt: { not: null } } }),
  deletions: await h.prisma.attachmentDeletion.count({ where: { attachment: { repairOrderId: f.order.id } } }), documents: await h.prisma.document.count({ where }),
  audit: await h.prisma.auditLog.count({ where: { ...where, actorId: f.member.id } }) };
}
async function change(f, mode) {
 if (mode === 'logout') return h.call(f.actor, 'post', '/auth/logout', {});
 if (mode === 'unassign') return h.call(h.actor, 'patch', `/repairs/${f.order.id}/assignment`, { assignedMemberId: null });
 if (mode === 'revoke') return h.call(h.actor, 'delete', f.root + '/' + f.item.id);
 return h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' });
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this file operation to wait on its database lock');
}
function denied(response, status, errors) {
 expect({ status: response.status, errors }).toEqual({ status, errors: [] });
 expect(response.body.error.code).toBe(status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : 'NOT_FOUND');
 expect(response.headers['content-type']).not.toContain('application/pdf'); expect(response.body.data).toBeUndefined();
}
async function queued(kind, mode, snapshot = false) {
 const f = await fixture(kind, { admin: mode === 'downgrade' || kind === 'PDF_CREATE' }), before = await state(f), holder = await client(), writer = await client({ snapshot });
 const entered = gate(), resume = gate(); let holding, pending;
 const memberHolder = kind === 'PDF_CREATE' && mode !== 'logout', unassign = mode === 'unassign';
 const db = holder.db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const row = await query(args);
  if ((memberHolder && model === 'OrganizationMember' && operation === 'update' && args.where.id === f.member.id)
   || (unassign && model === 'RepairOrder' && operation === 'update' && args.where.id === f.order.id)
   || (!memberHolder && !unassign && model === 'RepairWork' && operation === 'create' && args.data.repairOrderId === f.order.id)
   || (kind === 'PDF_CREATE' && mode === 'logout' && model === 'OrganizationSettings' && operation === 'update')) { entered.release(); await resume.promise; }
  return row;
 } } });
 try {
  holding = (memberHolder ? h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' }, h.restart(db))
   : unassign ? h.call(h.actor, 'patch', `/repairs/${f.order.id}/assignment`, { assignedMemberId: null }, h.restart(db))
    : kind === 'PDF_CREATE' ? h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty' }, h.restart(db))
     : h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { kind: 'NOTE', description: 'Synthetic file lock holder' }, h.restart(db))).then(r => r);
  await Promise.race([entered.promise, holding.then(() => { throw new Error('File lock holder ended before barrier'); })]);
  pending = send(f, writer.db).then(r => r); await blocked(writer.name);
  if (!memberHolder && !unassign) expect((await change(f, mode)).status).toBe(200);
  resume.release(); expect((await holding).status).toBe(memberHolder || unassign || kind === 'PDF_CREATE' ? 200 : 201);
  const response = await pending;
  if (mode === 'downgrade' && kind !== 'PDF_CREATE') {
   expect({ status: response.status, errors: writer.errors }).toEqual({ status: kind === 'UPLOAD' ? 201 : 200, errors: [] }); expect((await state(f)).audit).toBe(before.audit + 1);
  } else {
   denied(response, mode === 'unassign' ? 404 : mode === 'downgrade' ? 403 : 401, writer.errors);
   expect(await state(f)).toEqual({ ...before, ...(unassign ? { assigned: null } : {}) });
  }
 } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
}

it.each(writes)('executes and replays %s with one transaction connection and real S3', async kind => {
 const f = await fixture(kind), writer = await client({ connections: 1 });
 try {
  const before = await state(f), result = await send(f, writer.db); expect({ status: result.status, errors: writer.errors }).toEqual({ status: kind === 'REVOKE' ? 200 : 201, errors: [] });
  const after = await state(f); expect(after.audit).toBe(before.audit + 1); expect((await send(f, writer.db)).body).toEqual(result.body); expect(await state(f)).toEqual(after); expect(writer.errors).toEqual([]);
 } finally { await close(writer); }
}, 15000);
it.each(writes)('denies foreign %s on one connection without writes', async kind => {
 const f = await fixture(kind), before = await state(f), writer = await client({ connections: 1 }); f.actor = h.foreign;
 try { denied(await send(f, writer.db), 404, writer.errors); expect(await state(f)).toEqual(before); } finally { await close(writer); }
}, 15000);
it.each(writes)('denies queued %s after logout', async kind => { await queued(kind, 'logout'); }, 15000);
it.each(writes)('denies queued %s after deactivation', async kind => { await queued(kind, 'inactive'); }, 15000);
it.each(writes)('applies current role policy for queued %s after downgrade', async kind => { await queued(kind, 'downgrade'); }, 15000);
it.each(['UPLOAD', 'REVOKE'])('denies snapshot %s after technician unassignment', async kind => { await queued(kind, 'unassign', true); }, 15000);
it('denies snapshot PDF creation after queued administrator downgrade', async () => { await queued('PDF_CREATE', 'downgrade', true); }, 15000);

async function storageWait(kind, mode) {
 const f = await fixture(kind), before = await state(f), writer = await client({ connections: 1 }), pause = pauseStorage(kind); let pending;
 try {
  pending = send(f, writer.db).then(r => r);
  await Promise.race([pause.entered.promise, pending.then(r => { throw new Error('Storage request ended before real proxy barrier: ' + r.status); })]);
  if (mode) expect((await change(f, mode)).status).toBe(200);
  pause.resume.release(); const result = await pending;
  if (!mode) {
   expect(result.status).toBe(200); expect(writer.errors).toEqual([]);
   if (kind === 'PDF_READ') { expect(result.body.subarray(0, 5).toString()).toBe('%PDF-'); expect((await state(f)).audit).toBe(before.audit + 1); }
   else { expect(new URL(result.body.data.url).searchParams.get('X-Amz-Expires')).toBe('60'); expect((await fetch(result.body.data.url)).status).toBe(200); expect(await state(f)).toEqual(before); }
  } else {
   denied(result, ['unassign', 'revoke'].includes(mode) ? 404 : mode === 'downgrade' ? 403 : 401, writer.errors);
   expect(await state(f)).toEqual({ ...before, ...(mode === 'unassign' ? { assigned: null } : {}), ...(mode === 'revoke' ? { revoked: 1, deletions: 1 } : {}) });
   if (['UPLOAD', 'PDF_CREATE'].includes(kind)) expect((await fetch(await createStorage().sign(pause.key))).status).toBe(404);
  }
 } finally { pause.resume.release(); await Promise.allSettled([pending].filter(Boolean)); await close(writer); }
}
it.each(['logout', 'inactive', 'unassign', 'revoke'])('does not return a signed photo URL after %s during real S3 setup', async mode => { await storageWait('SIGN', mode); }, 15000);
it.each(['logout', 'inactive', 'downgrade'])('does not return PDF bytes after %s during a real S3 GET', async mode => { await storageWait('PDF_READ', mode); }, 15000);
it.each(['logout', 'inactive', 'downgrade'])('rejects PDF publication after %s during a real S3 PUT and removes only its candidate', async mode => { await storageWait('PDF_CREATE', mode); }, 15000);
it.each(['logout', 'unassign'])('rejects photo upload after %s during S3 PUT and cleans its candidate', async mode => { await storageWait('UPLOAD', mode); }, 15000);
it.each(['SIGN', 'PDF_READ'])('keeps authorized slow %s working with one connection', async kind => { await storageWait(kind); }, 15000);

it.each(['logout', 'inactive', 'downgrade'])('does not return an existing PDF receipt after %s during capture', async mode => {
 const f = await fixture('PDF_CREATE'), first = await send(f); expect(first.status).toBe(201);
 const before = await state(f), entered = gate(), resume = gate(), writer = await client({ connections: 1 }); let pending;
 const db = writer.db.$extends({ query: { document: { async findUnique({ args, query }) { const row = await query(args); if (row?.id === first.body.data.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  pending = send(f, db).then(r => r); await Promise.race([entered.promise, pending.then(r => { throw new Error('PDF replay ended before capture barrier: ' + r.status); })]);
  expect((await change(f, mode)).status).toBe(200); resume.release(); denied(await pending, mode === 'downgrade' ? 403 : 401, writer.errors); expect(await state(f)).toEqual(before);
 } finally { resume.release(); await Promise.allSettled([pending].filter(Boolean)); await close(writer); }
}, 15000);
it.each(['logout', 'inactive', 'downgrade'])('rolls back PDF download audit after %s while its FK write waits', async mode => {
 const f = await fixture('PDF_READ'), before = await state(f), holder = await client(), writer = await client(); const entered = gate(), resume = gate(); let holding, pending;
 const db = holder.db.$extends({ query: { repairWork: { async create({ args, query }) { const row = await query(args); if (args.data.repairOrderId === f.order.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  holding = h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { kind: 'NOTE', description: 'Synthetic PDF audit lock holder' }, h.restart(db)).then(r => r);
  await Promise.race([entered.promise, holding.then(() => { throw new Error('PDF audit holder ended before barrier'); })]);
  pending = send(f, writer.db).then(r => r); await blocked(writer.name); expect((await change(f, mode)).status).toBe(200);
  resume.release(); expect((await holding).status).toBe(201); denied(await pending, mode === 'downgrade' ? 403 : 401, writer.errors); expect(await state(f)).toEqual(before);
 } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
}, 15000);
