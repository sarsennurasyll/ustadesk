import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from '../integration/repair-workplace.js';
import { testClient } from '../integration/database.js';
let h;
beforeAll(async () => { h = await repairHarness(); });
afterAll(async () => h?.close());
const order = async extra => (await h.create(extra)).body.data;
const transition = (id, status, extra = {}, actor = h.actor) => h.call(actor, 'post', '/repairs/' + id + '/transitions', { status, ...extra });
it('persists full intake including exact price and disabled advance', async () => {
 const value = await order({ accessories: 'Synthetic cable', condition: 'Synthetic scratch', preliminaryPriceMinor: 123456, priority: 'URGENT', expectedAt: '2026-12-01T00:00:00Z' });
 expect(value).toMatchObject({ accessories: 'Synthetic cable', condition: 'Synthetic scratch', preliminaryPriceMinor: 123456, priority: 'URGENT', status: 'ACCEPTED' });
 expect((await h.create({ advance: 100 })).status).toBe(400);
});
it('retains repairs after a fresh API instance and independent PostgreSQL connection', async () => {
 const value = await order(), db = testClient();
 try { expect((await h.call(h.actor, 'get', '/repairs/' + value.id, undefined, h.restart(db))).body.data.number).toBe(value.number); }
 finally { await db.$disconnect(); }
});
it('allocates unique concurrent tenant numbers on separate connections', async () => {
 const db = testClient();
 try {
  const responses = await Promise.all([h.create(), ...Array.from({ length: 5 }, () => h.create({}, h.restart(db)))]);
  expect(responses.map(row => row.status)).toEqual(Array(6).fill(201));
  expect(new Set(responses.map(row => row.body.data.number)).size).toBe(6);
 } finally { await db.$disconnect(); }
});
it('deduplicates intake retries and rejects changed payload', async () => {
 const requestId = randomUUID(), a = await h.create({ requestId }), b = await h.create({ requestId });
 expect(a.body.data.id).toBe(b.body.data.id);
 expect((await h.create({ requestId, reportedIssue: 'Changed' })).status).toBe(409);
});
it('rejects cross tenant get, assignment, journal and works', async () => {
 const value = await order(), path = '/repairs/' + value.id;
 for (const suffix of ['', '/journal', '/attachments']) expect((await h.call(h.foreign, 'get', path + suffix)).status).toBe(404);
 expect((await h.call(h.foreign, 'patch', path + '/assignment', { assignedMemberId: null })).status).toBe(404);
 expect((await h.call(h.foreign, 'post', path + '/works', { description: 'Foreign' })).status).toBe(404);
});
it('records full workflow and refuses reopening terminal orders', async () => {
 const value = await order();
 for (const status of ['DIAGNOSIS', 'AWAITING_APPROVAL', 'AWAITING_PARTS', 'IN_REPAIR', 'QUALITY_CHECK', 'READY', 'DELIVERED']) expect((await transition(value.id, status)).status).toBe(200);
 expect((await transition(value.id, 'DIAGNOSIS', { reason: 'Reopen' })).status).toBe(409);
 expect((await h.call(h.actor, 'get', '/repairs/' + value.id + '/journal')).body.data.statusHistory).toHaveLength(8);
});
it('rejects invalid jumps and requires actor/reason on a return', async () => {
 const value = await order();
 expect((await transition(value.id, 'READY')).status).toBe(409);
 await transition(value.id, 'DIAGNOSIS');
 expect((await transition(value.id, 'ACCEPTED')).status).toBe(400);
 expect((await transition(value.id, 'ACCEPTED', { reason: 'Synthetic correction' })).status).toBe(200);
 const history = (await h.call(h.actor, 'get', '/repairs/' + value.id + '/journal')).body.data.statusHistory;
 expect(history.at(-1)).toMatchObject({ actorId: h.actor.membership.id, reason: 'Synthetic correction' });
});
it('checks assignment role, same tenant, active membership and audit no-op retry', async () => {
 const value = await order(), path = '/repairs/' + value.id + '/assignment';
 for (const id of [h.actor.membership.id, h.foreign.membership.id]) expect((await h.call(h.actor, 'patch', path, { assignedMemberId: id })).status).toBe(404);
 for (let n = 0; n < 2; n++) expect((await h.call(h.actor, 'patch', path, { assignedMemberId: h.member.id })).status).toBe(200);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: value.id, action: 'ASSIGNMENT_CHANGED' } })).toBe(1);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: false } });
 expect((await h.call(h.actor, 'patch', path, { assignedMemberId: h.member.id })).status).toBe(404);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { active: true } });
});
it('enforces assigned technician policy on cards and transitions', async () => {
 const assigned = await order({ assignedMemberId: h.member.id }), other = await order();
 expect((await h.call(h.technician, 'get', '/repairs/' + assigned.id)).status).toBe(200);
 expect((await h.call(h.technician, 'get', '/repairs/' + other.id)).status).toBe(404);
 expect((await transition(assigned.id, 'DIAGNOSIS', {}, h.technician)).status).toBe(200);
 expect((await transition(assigned.id, 'ACCEPTED', { reason: 'Return' }, h.technician)).status).toBe(403);
});
it('keeps public notes separate from internal journal and immutable audit', async () => {
 const value = await order(), path = '/repairs/' + value.id;
 for (const visibility of ['PRIVATE', 'PUBLIC']) expect((await h.call(h.actor, 'post', path + '/works', { description: visibility + ' synthetic note', visibility, kind: 'NOTE' })).status).toBe(201);
 const publicJournal = (await h.call(h.actor, 'get', path + '/journal?visibility=PUBLIC')).body.data;
 expect(publicJournal.items).toHaveLength(1);
 expect(Object.keys(publicJournal.items[0]).sort()).toEqual(['createdAt', 'description', 'id', 'kind']);
 expect(JSON.stringify(publicJournal)).not.toContain('PRIVATE');
 expect((await h.call(h.actor, 'get', path + '/audit')).body.data.items).toHaveLength(3);
 expect((await h.call(h.actor, 'delete', path + '/audit')).status).toBe(404);
});
it('rejects stale concurrent transitions without duplicate journal writes', async () => {
 const value = await order(), db = testClient();
 try {
  const responses = await Promise.all([transition(value.id, 'DIAGNOSIS', { expectedStatus: 'ACCEPTED' }), h.call(h.actor, 'post', '/repairs/' + value.id + '/transitions', { status: 'CANCELLED', expectedStatus: 'ACCEPTED' }, h.restart(db))]);
  expect(responses.map(row => row.status).sort()).toEqual([200, 409]);
  expect(await db.repairStatusHistory.count({ where: { repairOrderId: value.id } })).toBe(2);
 } finally { await db.$disconnect(); }
});
it('stores private photos and rejects attachment ownership, MIME and size violations', async () => {
 const value = await order(), other = await order(), path = '/repairs/' + value.id + '/attachments';
 const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
 const upload = (data, mime) => request(h.app).post('/api/v1' + path + '?requestId=' + randomUUID()).auth(h.actor.accessToken, { type: 'bearer' }).set('Content-Type', mime).send(data);
 const photo = await upload(bytes, 'image/png');
 expect(photo.status).toBe(201);
 expect((await upload(bytes, 'image/jpeg')).status).toBe(415);
 expect((await upload(Buffer.alloc(8 * 1024 * 1024 + 1), 'image/png')).status).toBe(413);
 expect((await h.call(h.actor, 'get', '/repairs/' + other.id + '/attachments/' + photo.body.data.id + '/download')).status).toBe(404);
 const signed = (await h.call(h.actor, 'get', path + '/' + photo.body.data.id + '/download')).body.data.url;
 expect((await fetch(signed)).status).toBe(200);
 const anonymous = new URL(signed); anonymous.search = '';
 expect((await fetch(anonymous)).status).toBe(403);
});
it('reports real dashboard counts, overdue, urgent, recent actions and zero-filled UTC charts', async () => {
 const before = (await h.call(h.actor, 'get', '/repairs/dashboard?days=7')).body.data;
 const value = await order({ priority: 'URGENT', expectedAt: '2020-01-01T00:00:00Z' });
 const data = (await h.call(h.actor, 'get', '/repairs/dashboard?days=7')).body.data;
 expect(data.active).toBe(before.active + 1);
 expect(data.overdue).toBe(before.overdue + 1);
 expect(data.chart).toHaveLength(7);
 expect(data.chart.at(-1).count).toBe(before.chart.at(-1).count + 1);
 expect(data.urgent.some(row => row.id === value.id)).toBe(true);
 expect(data.latestActions[0]).toMatchObject({ action: 'REPAIR_CREATED', repairOrderId: value.id });
 expect((await h.call(h.foreign, 'get', '/repairs/dashboard')).body.data.active).toBe(0);
});
it('applies composable filters, tenant validation and technician scope to overview', async () => {
 const value = await order({ assignedMemberId: h.member.id, priority: 'LOW' });
 const list = (await h.call(h.technician, 'get', '/repairs/workspace?priority=LOW&search=' + value.number)).body.data;
 expect(list.items.map(row => row.id)).toEqual([value.id]);
 expect((await h.call(h.actor, 'get', '/repairs/workspace?organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect((await h.call(h.actor, 'get', '/repairs/dashboard?days=8')).status).toBe(400);
 expect((await h.call(null, 'get', '/repairs/dashboard')).status).toBe(401);
 const overview = (await h.call(h.technician, 'get', '/repairs/dashboard')).body.data;
 expect(overview.latestActions.every(row => row.repairOrderId !== null)).toBe(true);
 const actual = await h.prisma.repairOrder.count({ where: { organizationId: h.actor.organization.id, assignedMemberId: h.member.id, status: { notIn: ['DELIVERED', 'CANCELLED', 'DECLINED'] } } });
 expect(overview.active).toBe(actual);
});
