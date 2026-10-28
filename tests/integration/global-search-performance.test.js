import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
import { repairHarness } from './repair-workplace.js';
import { explainGlobalSearch } from '../performance/global-search.js';
import { createSearchService } from '../../services/api/src/modules/search/service.js';
let h, target;
beforeAll(async () => {
 const url = isolatedTestUrl(process.env.TEST_DATABASE_URL); await prepareTestSchema(url); vi.stubEnv('TEST_DATABASE_URL', url);
 h = await repairHarness(); const organizationId = h.actor.organization.id;
 const data = Array.from({ length: 10000 }, (_, i) => ({ customerId: randomUUID(), deviceId: randomUUID(), orderId: randomUUID(), i }));
 target = data[8765];
 await h.prisma.$transaction(async tx => {
  await tx.customer.createMany({ data: data.map(({ customerId: id, i }) => ({ id, organizationId, name: 'Synthetic indexed ' + i, phone: '+1202555' + String(i).padStart(4, '0') })) });
  await tx.device.createMany({ data: data.map(({ deviceId: id, customerId, i }) => ({ id, organizationId, customerId, type: 'Phone', manufacturer: 'Synthetic', model: 'Fixture ' + i, serialNumber: 'SYN-' + String(i).padStart(12, '0') })) });
  await tx.repairOrder.createMany({ data: data.map(({ orderId: id, customerId, deviceId, i }) => ({ id, organizationId, customerId, deviceId, number: 'UST-2026-' + String(i).padStart(6, '0'), requestId: randomUUID(), fingerprint: 'synthetic-search-fixture', reportedIssue: 'Synthetic search workload', assignedMemberId: i % 2 ? h.member.id : null, status: i % 3 ? 'ACCEPTED' : 'DELIVERED' })) });
 }, { timeout: 30000 });
 for (const index of ['Customer_name_search_idx', 'Customer_phone_search_idx', 'Device_serial_search_idx', 'Device_model_search_idx', 'Device_manufacturer_search_idx', 'RepairOrder_number_search_idx', 'RepairOrder_issue_search_idx']) {
  await h.prisma.$queryRawUnsafe('SELECT gin_clean_pending_list(\'"' + index + '"\'::regclass)');
 }
 for (const table of ['Customer', 'Device', 'RepairOrder']) await h.prisma.$executeRawUnsafe('ANALYZE "' + table + '"');
 mkdirSync('.local/tmp/cx-07-performance', { recursive: true });
}, 120000);
afterAll(async () => { await h?.close(); vi.unstubAllEnvs(); });
it('uses actual phone and serial indexes for the production SQL shape on 10000 persisted orders', async () => {
 expect(await h.prisma.repairOrder.count({ where: { organizationId: h.actor.organization.id } })).toBe(10000);
 const [{ setting }] = await h.prisma.$queryRaw`SELECT setting FROM pg_settings WHERE name = 'enable_seqscan'`;
 expect(setting).toBe('on');
 for (const [q, index] of [['8765', 'Customer_phone_search_idx'], ['SYN-000000008765', 'Device_serial_search_idx']]) {
  const result = await explainGlobalSearch(h.prisma, { organizationId: h.actor.organization.id }, q);
  appendFileSync('.local/tmp/cx-07-performance/plans.jsonl', JSON.stringify({ q, index, executionMs: result['Execution Time'], plan: result.Plan }) + '\n');
  expect(JSON.stringify(result.Plan)).toContain(index);
  expect(result.Plan['Actual Rows']).toBe(1);
  const response = await h.call(h.actor, 'get', '/search?q=' + q); expect(response.status).toBe(200);
  expect(response.body.data.repairs.map(row => row.id)).toEqual([target.orderId]);
 }
});
it('keeps all returned rows bounded and SQL count constant for small and maximum limits', async () => {
 const counts = [], returned = [];
 const db = h.prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const value = await query(args); if (!model && operation === '$queryRaw') returned.push(value.length); return value;
 } } });
 const service = createSearchService(db, process.env.JWT_ACCESS_SECRET);
 for (const limit of [1, 10]) {
  returned.length = 0;
  const result = await service.search('Bearer ' + h.actor.accessToken, { q: 'Synthetic', limit });
  expect(result.repairs).toHaveLength(limit); expect(result.customers).toHaveLength(limit); expect(result.devices).toHaveLength(limit);
  expect(returned.every(count => count <= limit)).toBe(true); counts.push(returned.length);
 }
 expect(counts).toEqual([3, 3]);
});
it('enforces assigned-only search on representative data and rejects foreign tenants without counts', async () => {
 const yes = await h.call(h.technician, 'get', '/search?q=8765');
 expect(yes.body.data.repairs.map(row => row.id)).toEqual([target.orderId]);
 expect(yes.body.data.customers).toEqual([]);
 expect((await h.call(h.technician, 'get', '/search?q=8764')).body.data.repairs).toEqual([]);
 expect((await h.call(h.foreign, 'get', '/search?q=8765')).body.data).toEqual({ repairs: [], customers: [], devices: [] });
});
