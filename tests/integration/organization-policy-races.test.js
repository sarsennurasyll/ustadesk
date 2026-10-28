import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { policyHarness } from './policy-fixture.js';
import { testClient } from './database.js';
let h;
beforeAll(async () => { h = await policyHarness(); });
afterAll(async () => h?.close());
function client(label) {
 const url = new URL(process.env.TEST_DATABASE_URL); url.searchParams.set('application_name', label); url.searchParams.set('connection_limit', '1');
 return new PrismaClient({ datasources: { db: { url: url.href } } });
}
async function waitForLock(label) {
 for (let attempt = 0; attempt < 150; attempt++) {
  const rows = await h.prisma.$queryRaw`SELECT pid FROM pg_stat_activity WHERE application_name = ${label} AND wait_event_type = 'Lock'`;
  if (rows.length) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw new Error('Expected actual PostgreSQL lock wait was not observed');
}
for (const policyFirst of [true, false]) it('serializes actual policy PATCH and transition; policy first=' + policyFirst, async () => {
 expect((await h.settings({ requireApproval: { mode: 'never' } })).status).toBe(200);
 const { order } = await h.draft(), holder = testClient();
 const writerLabel = 'policy-' + randomUUID(), transitionLabel = 'transition-' + randomUUID();
 const writerDb = client(writerLabel), transitionDb = client(transitionLabel);
 const held = Promise.withResolvers(), release = Promise.withResolvers();
 let patch, transition;
 const holding = holder.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${h.actor.organization.id}::uuid FOR UPDATE`;
  held.resolve(); await release.promise;
 }, { timeout: 20000 });
 const startPatch = () => patch = h.call(h.actor, 'patch', h.settingsPath, { locale: 'ru', timeZone: 'Asia/Almaty', policies: { requireApproval: { mode: 'always' } } }, h.restart(writerDb)).then(row => row);
 const startTransition = () => transition = h.transition(h.actor, order, 'IN_REPAIR', {}, h.restart(transitionDb)).then(row => row);
 try {
  await held.promise;
  if (policyFirst) { startPatch(); await waitForLock(writerLabel); startTransition(); await waitForLock(transitionLabel); }
  else { startTransition(); await waitForLock(transitionLabel); startPatch(); await waitForLock(writerLabel); }
  release.resolve(); await holding;
  expect((await patch).status).toBe(200);
  const outcome = await transition; expect(outcome.status).toBe(policyFirst ? 409 : 200);
  if (policyFirst) expect(outcome.body.error.code).toBe('APPROVAL_REQUIRED');
  expect((await h.prisma.repairOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(policyFirst ? 'AWAITING_APPROVAL' : 'IN_REPAIR');
  expect(await h.prisma.repairStatusHistory.count({ where: { repairOrderId: order.id, toStatus: 'IN_REPAIR' } })).toBe(policyFirst ? 0 : 1);
  expect((await h.call(h.actor, 'get', h.settingsPath)).body.data.policies.requireApproval.mode).toBe('always');
 } finally {
  release.resolve(); await Promise.allSettled([holding, ...(patch ? [patch] : []), ...(transition ? [transition] : [])]);
  await Promise.all([holder.$disconnect(), writerDb.$disconnect(), transitionDb.$disconnect()]);
 }
}, 30000);
it('rejects a queued verbal request that did not acknowledge a newer committed customer decision', async () => {
 const { order, estimate } = await h.draft();
 const issue = () => h.call(h.actor, 'post', '/approvals', { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() });
 const first = await issue(); expect(first.status).toBe(201);
 expect((await h.call(null, 'post', '/public/approvals/' + first.body.data.id + '/decision', { version: estimate.version, requestId: randomUUID(), decision: 'REJECT', confirmed: true }).set('X-Approval-Token', first.body.data.token)).status).toBe(200);
 const next = await issue(); expect(next.status).toBe(201);
 const holder = testClient(), decisionLabel = 'decision-' + randomUUID(), manualLabel = 'verbal-' + randomUUID();
 const decisionDb = client(decisionLabel), manualDb = client(manualLabel);
 const held = Promise.withResolvers(), release = Promise.withResolvers(); let decision, manual;
 const holding = holder.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${order.id}::uuid FOR UPDATE`;
  held.resolve(); await release.promise;
 }, { timeout: 20000 });
 const input = { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID(), customerDecisionId: first.body.data.id, comment: 'Synthetic attestation acknowledging only the older decision' };
 try {
  await held.promise;
  decision = h.call(null, 'post', '/public/approvals/' + next.body.data.id + '/decision', { version: estimate.version, requestId: randomUUID(), decision: 'CLARIFICATION', confirmed: true }, h.restart(decisionDb)).set('X-Approval-Token', next.body.data.token).then(row => row);
  await waitForLock(decisionLabel);
  manual = h.call(h.actor, 'post', '/approvals/manual', input, h.restart(manualDb)).then(row => row); await waitForLock(manualLabel);
  release.resolve(); await holding; expect((await decision).status).toBe(200);
  const denied = await manual; expect(denied.status).toBe(409); expect(denied.body.error.code).toBe('CUSTOMER_DECISION_CONFLICT');
  expect(await h.prisma.manualApproval.count({ where: { repairOrderId: order.id } })).toBe(0);
  expect((await h.prisma.customerApproval.findUniqueOrThrow({ where: { id: next.body.data.id } })).decision).toBe('CLARIFICATION');
  const refreshed = await h.call(h.actor, 'post', '/approvals/manual', { ...input, requestId: randomUUID(), customerDecisionId: next.body.data.id, comment: 'Synthetic NEW verbal attestation after refreshed decision' }); expect(refreshed.status).toBe(201);
 } finally {
  release.resolve(); await Promise.allSettled([holding, decision, manual].filter(Boolean));
  await Promise.all([holder.$disconnect(), decisionDb.$disconnect(), manualDb.$disconnect()]);
 }
}, 30000);
for (const kind of ['manual', 'transition']) it('reauthenticates ' + kind + ' after a real repair lock wait and rejects a downgraded writer', async () => {
 const { order, estimate } = await h.draft(), holder = testClient(), label = 'manual-' + randomUUID(), waiting = client(label);
 const held = Promise.withResolvers(), release = Promise.withResolvers(); let pending;
 const holding = holder.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "RepairOrder" WHERE id = ${order.id}::uuid FOR UPDATE`;
  held.resolve(); await release.promise;
 }, { timeout: 20000 });
 try {
  await held.promise;
  pending = (kind === 'manual'
   ? h.call(h.actor, 'post', '/approvals/manual', { repairOrderId: order.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID(), comment: 'Synthetic queued verbal attestation' }, h.restart(waiting))
   : h.transition(h.actor, order, 'IN_REPAIR', {}, h.restart(waiting))).then(row => row);
  await waitForLock(label);
  await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'TECHNICIAN' } });
  release.resolve(); await holding;
  expect((await pending).status).toBe(kind === 'manual' ? 403 : 404);
  expect(await h.prisma.manualApproval.count({ where: { repairOrderId: order.id } })).toBe(0);
  expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'APPROVAL_MANUAL' } })).toBe(0);
 } finally {
  release.resolve(); await Promise.allSettled([holding, ...(pending ? [pending] : [])]);
  await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'OWNER' } });
  await Promise.all([holder.$disconnect(), waiting.$disconnect()]);
 }
}, 30000);
