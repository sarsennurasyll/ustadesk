import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { repairHarness } from '../integration/repair-workplace.js';
import { repairListOptions } from '../../apps/mobile/src/repairs/model.js';
import { createSynchronization } from '../../apps/mobile/src/synchronization/controller.js';
let h;
beforeAll(async () => {
 h = await repairHarness();
 const acceptedAt = new Date('2026-01-01T00:00:00Z');
 await h.prisma.repairOrder.createMany({ data: Array.from({ length: 4000 }, (_, i) => ({
  organizationId: h.actor.organization.id, customerId: h.customer.id, deviceId: h.device.id,
  assignedMemberId: i % 2 ? h.member.id : null, requestId: randomUUID(), fingerprint: 'synthetic-performance',
  number: `PERF-${String(i).padStart(6, '0')}`, reportedIssue: i % 100 === 0 ? 'needle synthetic' : 'synthetic workload',
  acceptedAt, preliminaryPriceMinor: '12345',
 })) });
 // Flush bulk-load GIN pending entries so the measured read reflects a settled index.
 await h.prisma.$queryRaw`SELECT gin_clean_pending_list('"RepairOrder_number_search_idx"'::regclass), gin_clean_pending_list('"RepairOrder_issue_search_idx"'::regclass)`;
 await h.prisma.$executeRaw`ANALYZE "RepairOrder"`;
}, 30000);
afterAll(async () => h?.close());

it('profiles identical-date list/search pages on representative synthetic data', async () => {
 for (const search of ['', 'needle']) {
  const plan = await h.prisma.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM "RepairOrder" WHERE "organizationId" = ${h.actor.organization.id}::uuid AND (number ILIKE ${'%' + search + '%'} OR "reportedIssue" ILIKE ${'%' + search + '%'}) ORDER BY "acceptedAt" DESC, id ASC LIMIT 20 OFFSET 20`;
  const result = plan[0]['QUERY PLAN'][0];
  appendFileSync('.codex-progress/tmp/performance-09-03.jsonl', JSON.stringify({ search, executionMs: result['Execution Time'], plan: result.Plan }) + '\n');
  expect(result.Plan['Actual Rows']).toBe(20);
  expect(JSON.stringify(result.Plan)).toContain(search ? 'RepairOrder_issue_search_idx' : 'RepairOrder_workspace_order_idx');
 }
 const first = await h.call(h.actor, 'get', '/repairs/workspace?pageSize=20&page=1');
 const second = await h.call(h.actor, 'get', '/repairs/workspace?pageSize=20&page=2');
 expect(first.status).toBe(200);
 expect(first.body.data.pagination.total).toBe(4000);
 expect(new Set([...first.body.data.items, ...second.body.data.items].map(row => row.id)).size).toBe(40);
 expect(first.body.data.items.every(row => row.preliminaryPriceMinor === 12345)).toBe(true);
 const search = await h.call(h.actor, 'get', '/repairs/workspace?search=needle&pageSize=20');
 expect(search.body.data.pagination.total).toBe(40);
});

it('preserves tenant and assigned-technician scope through pagination and search', async () => {
 expect((await h.call(h.foreign, 'get', '/repairs/workspace?search=synthetic')).body.data.pagination.total).toBe(0);
 const tech = await h.call(h.technician, 'get', '/repairs/workspace?pageSize=20');
 expect(tech.body.data.pagination.total).toBe(2000);
 expect(tech.body.data.items.every(row => row.assignedMemberId === h.member.id)).toBe(true);
 expect((await h.call(h.actor, 'get', '/repairs/workspace?pageSize=1000')).status).toBe(400);
});

it('keeps list query count constant as page size grows (no per-row reads)', async () => {
 const queries = [];
 const measured = h.prisma.$extends({ query: { $allModels: { async $allOperations({ model, operation, args, query }) {
  queries.push(model + '.' + operation); return query(args);
 } } } });
 const app = h.restart(measured);
 const counts = [];
 for (const size of [1, 50]) {
  queries.length = 0;
  const response = await h.call(h.actor, 'get', '/repairs/workspace?pageSize=' + size, undefined, app);
  expect(response.status).toBe(200);
  expect(response.body.data.items).toHaveLength(size);
  counts.push(queries.length);
  expect(queries.filter(q => q === 'RepairOrder.findMany')).toHaveLength(1);
 }
 expect(counts[1]).toBe(counts[0]);
 appendFileSync('.codex-progress/tmp/performance-09-03.jsonl', JSON.stringify({ modelQueryCounts: counts }) + '\n');
});

it('resync refreshes active tenant cache, retains cached data on failure and recovers', async () => {
 const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
 const key = repairListOptions('tenant-a').queryKey;
 let fail = false, value = 1;
 const observer = new QueryObserver(client, { queryKey: key, staleTime: repairListOptions('tenant-a').staleTime, queryFn: async () => { if (fail) throw new Error('synthetic offline'); return value; } });
 const unsubscribe = observer.subscribe(() => {});
 await observer.refetch();
 expect(observer.getCurrentResult().isStale).toBe(false);
 client.setQueryData(repairListOptions('tenant-b').queryKey, 99);
 const sync = createSynchronization({ queryClient: client, organizationId: 'tenant-a' });
 value = 2; await sync.ready();
 expect(client.getQueryData(key)).toBe(2);
 expect(client.getQueryData(repairListOptions('tenant-b').queryKey)).toBe(99);
 fail = true; await sync.resync();
 expect(sync.store.getState().state).toBe('cachedError');
 expect(client.getQueryData(key)).toBe(2);
 fail = false; value = 3; await sync.ready();
 expect(client.getQueryData(key)).toBe(3);
 expect(sync.store.getState().state).toBe('ready');
 unsubscribe(); sync.stop(); client.clear();
});
