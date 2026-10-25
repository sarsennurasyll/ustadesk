import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';

let h, url, passwordHash;
const clients = new Set(), kinds = ['DIAGNOSTIC', 'ESTIMATE', 'ISSUE', 'REVOKE'];
const gate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
beforeAll(async () => {
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('schema', schema);
 passwordHash = (await h.prisma.user.findUniqueOrThrow({ where: { id: h.foreign.user.id } })).passwordHash;
});
afterAll(async () => { await Promise.all([...clients].map(db => db.$disconnect())); await h?.close(); });
async function client({ connections = 2, snapshot = false } = {}) {
 const value = new URL(url); value.searchParams.set('connection_limit', String(connections));
 const errors = [], db = new PrismaClient({ datasources: { db: { url: value.href } } }).$extends({ query: {
  async $allOperations({ operation, args, query }) {
   try { return await query(args); }
   catch (error) { errors.push({ query: operation, code: error.code, databaseCode: error.meta?.code ?? null }); throw error; }
  },
 } }); clients.add(db);
 const name = 'diagnosis-race-' + randomUUID(), pids = new Set(), ready = gate();
 await Promise.all(Array.from({ length: connections }, () => db.$transaction(async tx => {
  await tx.$queryRaw`SELECT set_config('application_name', ${name}, false)`;
  if (snapshot) await tx.$queryRaw`SELECT set_config('default_transaction_isolation', 'repeatable read', false)`;
  const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`; pids.add(pid);
  if (pids.size === connections) ready.release(); await ready.promise;
 })));
 expect(pids.size).toBe(connections); return { db, name, errors };
}
async function close(...rows) { await Promise.all(rows.filter(Boolean).map(async row => { await row.db.$disconnect(); clients.delete(row.db); })); }
async function fixture(kind, { admin = ['ISSUE', 'REVOKE'].includes(kind), assigned = true } = {}) {
 const user = await h.prisma.user.create({ data: { name: 'Synthetic diagnosis actor', email: 'diagnosis-' + randomUUID() + '@example.test', passwordHash } });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: user.id, role: 'TECHNICIAN' } });
 const login = await h.call(null, 'post', '/auth/login', { email: user.email, password: 'placeholder-crm-password' }); expect(login.status).toBe(200);
 const created = await h.create({ assignedMemberId: assigned ? member.id : null }); expect(created.status).toBe(201);
 const order = created.body.data;
 expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS' })).status).toBe(200);
 if (admin) expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${member.id}`, { role: 'ADMINISTRATOR' })).status).toBe(200);
 const estimateInput = { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic diagnosis labor', quantity: 3, unitPriceMinor: 101 }], risk: 'Synthetic diagnosis risk', expiresAt: new Date(Date.now() + 86400000).toISOString(), requestId: randomUUID() };
 let row, input, path;
 if (kind === 'DIAGNOSTIC') { path = '/diagnostics'; input = { repairOrderId: order.id, findings: 'Synthetic diagnosis finding', outcome: 'REPAIRABLE', requestId: randomUUID() }; }
 else if (kind === 'ESTIMATE') { path = '/estimates'; input = estimateInput; }
 else {
  const estimate = await h.call(h.actor, 'post', '/estimates', estimateInput); expect(estimate.status).toBe(201);
  expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'AWAITING_APPROVAL' })).status).toBe(200);
  input = { repairOrderId: order.id, estimateId: estimate.body.data.id, version: estimate.body.data.version, requestId: randomUUID() }; path = '/approvals';
  if (kind === 'REVOKE') {
   const issued = await h.call(h.actor, 'post', path, input); expect(issued.status).toBe(201); row = issued.body.data;
   input = {}; path = '/approvals/' + row.id + '/revoke';
  }
 }
 return { kind, member, actor: login.body.data, order, input, path, row };
}
const send = (f, db) => h.call(f.actor, 'post', f.path, f.input, db ? h.restart(db) : undefined);
const history = f => `/repairs/${f.order.id}/` + ({ DIAGNOSTIC: 'diagnostics', ESTIMATE: 'estimates', ISSUE: 'approvals' })[f.kind];
async function state(f) {
 const order = await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: f.order.id } }), where = { repairOrderId: order.id };
 return { status: order.status, assigned: order.assignedMemberId,
  diagnostics: await h.prisma.diagnostic.count({ where }), estimates: await h.prisma.estimate.count({ where }),
  estimateItems: await h.prisma.estimateItem.count({ where: { estimate: { repairOrderId: order.id } } }),
  approvals: (await h.prisma.customerApproval.findMany({ where, orderBy: { id: 'asc' } })).map(row => ({ id: row.id, decision: row.decision, revokedAt: row.revokedAt?.toISOString() ?? null, decidedAt: row.decidedAt?.toISOString() ?? null })),
  audit: await h.prisma.auditLog.count({ where: { ...where, actorId: f.member.id } }) };
}
async function blocked(name) {
 const until = Date.now() + 3000;
 while (Date.now() < until) {
  const rows = await h.prisma.$queryRaw`SELECT wait_event_type AS kind, cardinality(pg_blocking_pids(pid)) AS blockers FROM pg_stat_activity WHERE application_name = ${name}`;
  if (rows.some(row => row.kind === 'Lock' && row.blockers > 0)) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected this diagnosis/approval writer to wait on its domain lock');
}
async function race(kind, mode, { replay = false, snapshot = false } = {}) {
 const f = await fixture(kind, { admin: mode.startsWith('downgrade') || ['ISSUE', 'REVOKE'].includes(kind), assigned: mode !== 'downgrade-unassigned' });
 if (replay) expect((await send(f)).status).toBe(kind === 'REVOKE' ? 200 : 201);
 const before = await state(f), holder = await client(), writer = await client({ snapshot });
 const entered = gate(), resume = gate(); let holding, pending;
 const changeOrder = ['unassign', 'status'].includes(mode), memberMode = ['inactive', 'downgrade', 'downgrade-unassigned'].includes(mode);
 const holdMember = memberMode && kind !== 'REVOKE';
 const db = holder.db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const row = await query(args);
  if ((holdMember && model === 'OrganizationMember' && operation === 'update' && args.where.id === f.member.id)
   || (changeOrder && model === 'RepairOrder' && operation === 'update' && args.where.id === f.order.id)
   || (!holdMember && !changeOrder && model === 'RepairWork' && operation === 'create' && args.data.repairOrderId === f.order.id)) { entered.release(); await resume.promise; }
  return row;
 } } });
 const changeMember = () => h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/members/${f.member.id}`, mode === 'inactive' ? { active: false } : { role: 'TECHNICIAN' }, holdMember ? h.restart(db) : undefined);
 try {
  holding = (holdMember ? changeMember()
   : mode === 'unassign' ? h.call(h.actor, 'patch', `/repairs/${f.order.id}/assignment`, { assignedMemberId: null }, h.restart(db))
    : mode === 'status' ? h.call(h.actor, 'post', `/repairs/${f.order.id}/transitions`, { status: kind === 'ISSUE' ? 'DIAGNOSIS' : 'AWAITING_APPROVAL', reason: 'Synthetic current status check' }, h.restart(db))
     : h.call(h.actor, 'post', `/repairs/${f.order.id}/works`, { description: 'Synthetic diagnosis lock holder', kind: 'NOTE' }, h.restart(db))).then(result => result);
  await Promise.race([entered.promise, holding.then(result => { throw new Error('Holder ended before diagnosis barrier: ' + result.status); })]);
  pending = send(f, writer.db).then(result => result); await blocked(writer.name);
  if (mode === 'logout') expect((await h.call(f.actor, 'post', '/auth/logout', {})).status).toBe(200);
  if (memberMode && !holdMember) expect((await changeMember()).status).toBe(200);
  resume.release(); expect((await holding).status).toBe(holdMember || changeOrder ? 200 : 201);
  const response = await pending;
  if (mode === 'downgrade') {
   expect({ status: response.status, errors: writer.errors }).toEqual({ status: 201, errors: [] });
   const after = await state(f); expect(after.audit).toBe(before.audit + 1);
   expect(kind === 'DIAGNOSTIC' ? after.diagnostics : after.estimates).toBe((kind === 'DIAGNOSTIC' ? before.diagnostics : before.estimates) + 1);
  } else {
   const status = ['logout', 'inactive'].includes(mode) ? 401 : mode === 'status' ? 409 : ['ISSUE', 'REVOKE'].includes(kind) ? 403 : 404;
   expect({ status: response.status, errors: writer.errors, state: await state(f) }).toEqual({ status, errors: [], state: { ...before,
    ...(mode === 'unassign' ? { assigned: null } : {}), ...(mode === 'status' ? { status: kind === 'ISSUE' ? 'DIAGNOSIS' : 'AWAITING_APPROVAL' } : {}) } });
   expect(response.body.error.code).toBe(status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 409 ? 'INVALID_STATUS' : 'NOT_FOUND');
  }
 } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
}

it.each(kinds)('executes and replays authorized %s on one transaction connection', async kind => {
 const f = await fixture(kind), writer = await client({ connections: 1 });
 try {
  const before = await state(f), response = await send(f, writer.db);
  expect({ status: response.status, errors: writer.errors }).toEqual({ status: kind === 'REVOKE' ? 200 : 201, errors: [] });
  const after = await state(f); expect(after.audit).toBe(before.audit + 1);
  if (kind === 'DIAGNOSTIC') expect(after.diagnostics).toBe(before.diagnostics + 1);
  if (kind === 'ESTIMATE') { expect(after.estimates).toBe(before.estimates + 1); expect(response.body.data.totalMinor).toBe(303); }
  if (kind === 'ISSUE') { expect(after.approvals).toHaveLength(1); expect(response.body.data.token).toHaveLength(64); }
  if (kind === 'REVOKE') expect(after.approvals[0].revokedAt).not.toBeNull();
  expect((await send(f, writer.db)).body).toEqual(response.body); expect(await state(f)).toEqual(after); expect(writer.errors).toEqual([]);
 } finally { await close(writer); }
}, 15000);
it.each(['DIAGNOSTIC', 'ESTIMATE', 'ISSUE'])('reads real %s history on one transaction connection', async kind => {
 const f = await fixture(kind); expect((await send(f)).status).toBe(201); const writer = await client({ connections: 1 });
 try {
  const response = await h.call(f.actor, 'get', history(f), undefined, h.restart(writer.db));
  expect({ status: response.status, errors: writer.errors }).toEqual({ status: 200, errors: [] });
  expect(response.body.data.pagination.total).toBe(1); expect(response.body.data.items).toHaveLength(1);
  for (const row of response.body.data.items) { expect(row).not.toHaveProperty('tokenHash'); expect(row).not.toHaveProperty('fingerprint'); }
 } finally { await close(writer); }
}, 15000);
it.each(kinds)('denies foreign %s on one connection without effects or SQL errors', async kind => {
 const f = await fixture(kind), before = await state(f), writer = await client({ connections: 1 }); f.actor = h.foreign;
 try {
  const response = await send(f, writer.db);
  expect({ status: response.status, errors: writer.errors, state: await state(f) }).toEqual({ status: 404, errors: [], state: before });
  expect(response.body.error.code).toBe('NOT_FOUND');
 } finally { await close(writer); }
}, 15000);
it.each(['DIAGNOSTIC', 'ESTIMATE', 'ISSUE'])('denies foreign %s history on one connection', async kind => {
 const f = await fixture(kind), writer = await client({ connections: 1 });
 try {
  const before = await state(f), response = await h.call(h.foreign, 'get', history(f), undefined, h.restart(writer.db));
  expect({ status: response.status, errors: writer.errors, state: await state(f) }).toEqual({ status: 404, errors: [], state: before });
  expect(response.body.error.code).toBe('NOT_FOUND');
 } finally { await close(writer); }
}, 15000);
it.each(kinds)('denies queued %s after logout', async kind => { await race(kind, 'logout'); }, 15000);
it.each(kinds)('denies queued %s after membership deactivation', async kind => { await race(kind, 'inactive'); }, 15000);
it.each(kinds)('denies queued %s when an unassigned administrator becomes technician', async kind => { await race(kind, 'downgrade-unassigned'); }, 15000);
it.each(['DIAGNOSTIC', 'ESTIMATE'])('preserves assigned technician %s after administrator downgrade', async kind => { await race(kind, 'downgrade'); }, 15000);
it.each(['DIAGNOSTIC', 'ESTIMATE'])('denies snapshot %s after unassignment without a serialization failure', async kind => { await race(kind, 'unassign', { snapshot: true }); }, 15000);
it.each(['DIAGNOSTIC', 'ESTIMATE', 'ISSUE'])('returns current status conflict for snapshot %s', async kind => { await race(kind, 'status', { snapshot: true }); }, 15000);
it.each(kinds)('denies revoked-session %s replay after a repair lock wait', async kind => { await race(kind, 'logout', { replay: true }); }, 15000);

const decision = () => ({ version: 1, requestId: randomUUID(), decision: 'APPROVE', confirmed: true, comment: 'Synthetic explicit decision' });
const publicCall = (f, input, db) => h.call(null, input ? 'post' : 'get', '/public/approvals/' + f.row.id + (input ? '/decision' : ''), input, db ? h.restart(db) : undefined).set('X-Approval-Token', f.row.token);
async function approvalRace(mode) {
 const f = await fixture('REVOKE'), holder = await client(), writer = await client({ snapshot: true });
 const entered = gate(), resume = gate(); let holding, pending; const payload = decision();
 const db = holder.db.$extends({ query: { customerApproval: { async update({ args, query }) { const row = await query(args); if (args.where.id === f.row.id) { entered.release(); await resume.promise; } return row; } } } });
 try {
  holding = (mode === 'revoked' ? h.call(h.actor, 'post', f.path, {}, h.restart(db)) : publicCall(f, payload, db)).then(result => result);
  await Promise.race([entered.promise, holding.then(() => { throw new Error('Approval holder ended before row barrier'); })]);
  pending = (mode === 'decided' ? send(f, writer.db) : publicCall(f, payload, writer.db)).then(result => result); await blocked(writer.name);
  resume.release(); expect((await holding).status).toBe(200);
  const response = await pending;
  expect({ status: response.status, errors: writer.errors }).toEqual({ status: mode === 'replay' ? 200 : 409, errors: [] });
  const stored = await h.prisma.customerApproval.findUniqueOrThrow({ where: { id: f.row.id } });
  expect(stored.decision).toBe(mode === 'revoked' ? null : 'APPROVE'); expect(Boolean(stored.revokedAt)).toBe(mode === 'revoked');
  if (mode !== 'replay') expect(response.body.error.code).toBe(mode === 'revoked' ? 'APPROVAL_REVOKED' : 'ALREADY_DECIDED');
  else expect(response.body).toEqual((await holding).body);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: f.order.id, action: 'APPROVAL_DECIDED' } })).toBe(mode === 'revoked' ? 0 : 1);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: f.order.id, action: 'APPROVAL_REVOKED' } })).toBe(mode === 'revoked' ? 1 : 0);
  expect(await h.prisma.notificationEvent.count({ where: { repairOrderId: f.order.id, kind: 'APPROVAL' } })).toBe(mode === 'revoked' ? 0 : await h.prisma.organizationMember.count({ where: { organizationId: h.actor.organization.id, active: true, OR: [{ role: { in: ['OWNER', 'ADMINISTRATOR'] } }, { id: f.member.id }] } }));
 } finally { resume.release(); await Promise.allSettled([holding, pending].filter(Boolean)); await close(holder, writer); }
}
it('denies snapshot staff revocation after an explicit customer decision', async () => { await approvalRace('decided'); }, 15000);
it('denies snapshot public decision after committed revocation', async () => { await approvalRace('revoked'); }, 15000);
it('replays a queued snapshot customer decision without duplicate audit or outbox', async () => { await approvalRace('replay'); }, 15000);
it('keeps public view read-only and explicit decision idempotent on one connection', async () => {
 const f = await fixture('REVOKE'), writer = await client({ connections: 1 });
 try {
  const before = await state(f), view = await publicCall(f, undefined, writer.db); expect(view.status).toBe(200); expect(view.body.data.estimate.totalMinor).toBe(303); expect(await state(f)).toEqual(before);
  const payload = decision(), accepted = await publicCall(f, payload, writer.db); expect(accepted.status).toBe(200);
  expect((await publicCall(f, payload, writer.db)).body).toEqual(accepted.body); expect(writer.errors).toEqual([]);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: f.order.id, action: 'APPROVAL_DECIDED' } })).toBe(1);
 } finally { await close(writer); }
}, 15000);
