import { beforeAll, afterAll, it, expect } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { repairHarness } from '../integration/repair-workplace.js';
import { drillSource, postgresTools, restoreDrill } from '../../scripts/operations/restore-drill.js';
let h, restored, order, parallelWorkers;
beforeAll(async () => {
 h = await repairHarness(); order = (await h.create()).body.data;
 parallelWorkers = (await h.prisma.$queryRaw`SELECT current_setting('max_parallel_workers_per_gather') AS value`)[0].value;
 const result = await restoreDrill(process.env.TEST_DATABASE_URL);
 restored = new PrismaClient({ datasources: { db: { url: result.url } } });
}, 120000);
afterAll(async () => { await restored?.$disconnect(); await h?.close(); });
it('restores real repair records and tenant relationships into a distinct database', async () => {
 expect((await restored.$queryRaw`SELECT current_database() AS name`)[0].name).toMatch(/^ustadesk_restore_/);
 expect((await restored.repairOrder.findUniqueOrThrow({ where: { id: order.id } })).customerId).toBe(h.customer.id);
 expect((await restored.customer.findUniqueOrThrow({ where: { id: h.customer.id } })).organizationId).toBe(h.actor.organization.id);
 expect((await h.prisma.$queryRaw`SELECT current_setting('max_parallel_workers_per_gather') AS value`)[0].value).toBe(parallelWorkers);
});
it('restores foreign keys and unique constraints', async () => {
 await expect(restored.device.create({ data: { organizationId: h.foreign.organization.id, customerId: h.customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Invalid cross tenant' } })).rejects.toMatchObject({ code: 'P2003' });
 const row = await restored.repairOrder.findUniqueOrThrow({ where: { id: order.id } });
 const { id: _id, ...data } = row;
 void _id;
 await expect(restored.repairOrder.create({ data })).rejects.toMatchObject({ code: 'P2002' });
});
it('serves restored data through real authorization and keeps source intact', async () => {
 const app = h.restart(restored);
 expect((await h.call(h.actor, 'get', '/repairs/' + order.id, undefined, app)).status).toBe(200);
 expect((await h.call(h.foreign, 'get', '/repairs/' + order.id, undefined, app)).status).toBe(404);
 expect(await h.prisma.repairOrder.findUnique({ where: { id: order.id } })).not.toBeNull();
});
it('refuses nonlocal, development and unisolated backup sources', () => {
 for (const url of ['postgresql://localhost/ustadesk_dev', 'postgresql://remote/ustadesk_test', 'postgresql://localhost/ustadesk_test']) expect(() => drillSource(url)).toThrow();
});
it('fails explicitly when the configured PostgreSQL client is unavailable', () => {
 const previous = process.env.PG_BIN_DIR;
 try {
  process.env.PG_BIN_DIR = '.codex-progress/tmp/nonexistent-pg-client';
  expect(() => postgresTools(17)).toThrow('Compatible PostgreSQL clients required');
 } finally {
  if (previous === undefined) delete process.env.PG_BIN_DIR;
  else process.env.PG_BIN_DIR = previous;
 }
});
