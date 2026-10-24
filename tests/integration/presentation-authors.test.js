import { beforeAll, afterAll, it, expect } from 'vitest';
import { repairHarness } from './repair-workplace.js';
import { withActorNames } from '../../services/api/src/modules/members/service.js';
let h, order;
beforeAll(async () => { h = await repairHarness(); order = (await h.create({ assignedMemberId: h.member.id })).body.data; });
afterAll(async () => { if (h) await h.prisma.$disconnect(); });
it('adds only scoped author display names to authenticated journal/dashboard', async () => {
 const journal = await h.call(h.technician, 'get', `/repairs/${order.id}/journal`);
 expect(journal.status).toBe(200); expect(journal.body.data.statusHistory[0].actorName).toBe(h.actor.user.name);
 expect(journal.body.data.statusHistory[0]).not.toHaveProperty('user');
 expect(JSON.stringify(journal.body.data)).not.toContain(h.actor.user.email);
 const dashboard = await h.call(h.technician, 'get', '/repairs/dashboard?days=7');
 expect(dashboard.status).toBe(200); expect(dashboard.body.data.latestActions[0].actorName).toBe(h.actor.user.name);
 expect((await h.call(h.foreign, 'get', `/repairs/${order.id}/journal`)).status).toBe(404);
});
it('resolves diagnostic authors without broadening public projection or employee access', async () => {
 expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS' })).status).toBe(200);
 expect((await h.call(h.technician, 'post', '/diagnostics', { repairOrderId: order.id, findings: 'Synthetic findings', outcome: 'REPAIRABLE' })).status).toBe(201);
 const history = await h.call(h.actor, 'get', `/repairs/${order.id}/diagnostics`);
 expect(history.status).toBe(200); expect(history.body.data.items[0].actorName).toBe(h.foreign.user.name);
 expect(JSON.stringify(history.body.data)).not.toContain(h.foreign.user.email);
 expect((await h.call(h.foreign, 'get', `/repairs/${order.id}/diagnostics`)).status).toBe(404);
 await h.call(h.actor, 'post', `/repairs/${order.id}/works`, { description: 'Synthetic public note', visibility: 'PUBLIC', kind: 'NOTE' });
 const projection = await h.call(h.technician, 'get', `/repairs/${order.id}/journal?visibility=PUBLIC`);
 expect(projection.status).toBe(200); expect(projection.body.data.items).toHaveLength(1);
 expect(projection.body.data.items[0]).not.toHaveProperty('actorId'); expect(projection.body.data.items[0]).not.toHaveProperty('actorName');
 expect((await h.call(h.technician, 'get', `/organizations/${h.actor.organization.id}/members`)).status).toBe(403);
});
it('cannot resolve another tenant or missing authors even for mixed stored IDs', async () => {
 const rows = [{ actorId: h.actor.membership.id }, { actorId: h.foreign.membership.id }, { actorId: null }];
 const names = await withActorNames(h.prisma, h.actor.organization.id, rows);
 expect(names[0].actorName).toBe(h.actor.user.name); expect(names[1].actorName).toBeNull(); expect(names[2].actorName).toBeNull();
 expect(Object.keys(names[0]).sort()).toEqual(['actorId','actorName']);
 expect(await withActorNames(h.prisma, h.actor.organization.id, [])).toEqual([]);
});
