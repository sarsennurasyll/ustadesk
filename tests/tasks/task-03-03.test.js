import { randomUUID, randomInt } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import request from 'supertest';
import { canUseCRM, crmListOptions, customerFormSchema, deviceFormSchema, saveCRM, hasDuplicatePhone } from '../../apps/mobile/src/crm/model.js';
import { testClient } from '../integration/database.js';
import { createApp } from '../../services/api/src/app.js';
import { createLogger } from '../../services/api/src/logger.js';
const digits = String(randomInt(1000000, 9999999));
const localPhone = "8701" + digits;
const normalizedPhone = "+" + "7701" + digits;
const prisma = testClient();
const app = createApp({ prisma, logger: createLogger('silent') });
afterAll(() => prisma.$disconnect());
it('normalizes mobile drafts and validates required fields without sending invalid data', () => {
 expect(customerFormSchema.parse({ name: ' Test ', phone: localPhone, email: '', notes: '' })).toEqual({ name: 'Test', phone: normalizedPhone, email: null, notes: null });
 expect(customerFormSchema.safeParse({ name: '', phone: '123' }).success).toBe(false);
 expect(deviceFormSchema.parse({ customerId: randomUUID(), type: 'Phone', manufacturer: 'Synthetic', model: 'M', serialNumber: '' }).serialNumber).toBeNull();
 expect(deviceFormSchema.safeParse({ customerId: 'invalid', type: '', manufacturer: '', model: '' }).success).toBe(false);
});
it('isolates cache by organization, search, page and customer', () => {
 const a = crmListOptions('a', 'devices', { search: ' M ', customerId: 'c' });
 expect(new URL(a.url, 'http://localhost').searchParams.get('search')).toBe('M');
 expect(a.queryKey).not.toEqual(crmListOptions('b', 'devices').queryKey);
 expect(a.queryKey).not.toEqual(crmListOptions('a', 'devices', { page: 2 }).queryKey);
 expect(a.queryKey).not.toEqual(crmListOptions('a', 'devices', { search: 'M', customerId: 'other' }).queryKey);
});
it('matches API role policy and rejects unknown identities', () => {
 for (const role of ['OWNER', 'ADMINISTRATOR']) expect(canUseCRM({ membership: { role } })).toBe(true);
 expect(canUseCRM({ membership: { role: 'TECHNICIAN' } })).toBe(false);
 expect(canUseCRM(null)).toBe(false);
});
it('mobile save and list functions consume real HTTP/DB responses including duplicate warnings', async () => {
 const registered = await request(app).post('/api/v1/auth/register').send({ name: 'Synthetic UI', organizationName: 'Synthetic CRM', email: `crm-ui-${randomUUID()}@example.test`, password: 'placeholder-crm-ui-password' });
 expect(registered.status).toBe(201);
 const actor = registered.body.data;
 const send = async ({ method = 'get', url, data }) => {
  const response = await request(app)[method](url).auth(actor.accessToken, { type: 'bearer' }).send(data);
  if (response.status >= 400) throw new Error(`HTTP ${response.status}`);
  return { data: response.body };
 };
 const input = customerFormSchema.parse({ name: 'Synthetic UI Customer', phone: '+442012345678', email: '', notes: '' });
 const first = await saveCRM(send, 'customers', null, input);
 expect(hasDuplicatePhone(first)).toBe(false);
 const second = await saveCRM(send, 'customers', null, input);
 expect(hasDuplicatePhone(second)).toBe(true);
 const updated = await saveCRM(send, 'customers', first.id, { ...input, name: 'Synthetic Updated' });
 expect(updated.name).toBe('Synthetic Updated');
 const device = await saveCRM(send, 'devices', null, deviceFormSchema.parse({ customerId: first.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Alpha', serialNumber: '' }));
 expect(device.customerId).toBe(first.id);
 const options = crmListOptions(actor.organization.id, 'devices', { customerId: first.id, search: 'Alpha' });
 expect((await send({ url: options.url })).data.data.items.map(item => item.id)).toEqual([device.id]);
 await prisma.organizationMember.update({ where: { id: actor.membership.id }, data: { role: 'TECHNICIAN' } });
 await expect(saveCRM(send, 'customers', first.id, input)).rejects.toThrow('HTTP 403');
 expect((await prisma.customer.findUniqueOrThrow({ where: { id: first.id } })).name).toBe('Synthetic Updated');
});
