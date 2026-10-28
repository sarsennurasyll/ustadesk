import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { repairHarness } from './repair-workplace.js';
export async function policyHarness() {
 const h = await repairHarness();
 const registered = await h.call(null, 'post', '/auth/register', { name: 'Synthetic Administrator', organizationName: 'Synthetic Other Workshop', email: 'policy-' + randomUUID() + '@example.test', password: 'placeholder-policy-password' });
 expect(registered.status).toBe(201);
 await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: registered.body.data.user.id, role: 'ADMINISTRATOR' } });
 const switched = await h.call(registered.body.data, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id });
 expect(switched.status).toBe(200);
 const actors = { OWNER: h.actor, ADMINISTRATOR: switched.body.data, TECHNICIAN: h.technician };
 const settingsPath = '/organizations/' + h.actor.organization.id + '/settings';
 const settings = (policies, actor = h.actor) => h.call(actor, 'patch', settingsPath, { locale: 'ru', timeZone: 'Asia/Almaty', policies });
 const transition = (actor, order, status, extra = {}, app) => h.call(actor, 'post', '/repairs/' + order.id + '/transitions', { status, ...extra }, app);
 const draft = async ({ estimate = true, amountMinor = 10000 } = {}) => {
  const created = await h.create({ assignedMemberId: h.member.id, preliminaryPriceMinor: amountMinor });
  expect(created.status).toBe(201); const order = created.body.data;
  expect((await transition(h.actor, order, 'DIAGNOSIS')).status).toBe(200);
  let price;
  if (estimate) {
   const response = await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic policy work', quantity: 1, unitPriceMinor: amountMinor }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 86400000).toISOString() });
   expect(response.status).toBe(201); price = response.body.data;
  }
  expect((await transition(h.actor, order, 'AWAITING_APPROVAL')).status).toBe(200);
  return { order, estimate: price };
 };
 const ready = async () => {
  const { order } = await draft({ estimate: false });
  for (const status of ['IN_REPAIR', 'QUALITY_CHECK', 'READY']) expect((await transition(h.actor, order, status)).status).toBe(200);
  return order;
 };
 return { ...h, actors, settings, settingsPath, transition, draft, ready };
}
