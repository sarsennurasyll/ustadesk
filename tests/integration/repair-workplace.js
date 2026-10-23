import { randomUUID } from 'node:crypto';
import { crmHarness } from './crm.js';
export async function repairHarness() {
 const h = await crmHarness();
 const customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Workplace', phone: '+442012345678' })).body.data;
 const device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Workplace' })).body.data;
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: h.foreign.user.id, role: 'TECHNICIAN' } });
 const login = (await h.call(null, 'post', '/auth/login', { email: h.foreign.user.email, password: 'placeholder-crm-password' })).body.data;
 const technician = (await h.call(login, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id })).body.data;
 const create = (extra = {}, app) => h.call(h.actor, 'post', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic workplace repair', requestId: randomUUID(), ...extra }, app);
 return { ...h, customer, device, member, technician, create };
}
