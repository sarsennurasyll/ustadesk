import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { notificationWorkerFixture } from '../integration/notification-worker-fixture.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
Object.assign(process.env, runtime, { NODE_ENV: 'test' });
const implementation = path.resolve(process.argv[4] ?? 'services/api/src/modules/notifications/scheduled.js');
assert.ok(implementation.startsWith(root + path.sep));
const { enqueueScheduledNotifications } = await import(pathToFileURL(implementation));
const file = path.join(evidence, 'private-tenant-fixture.json');
let cases;
if (phase === 'before') {
 assert.ok(!fs.existsSync(file), 'Baseline must not be overwritten'); cases = [];
 for (const count of [1, 100, 1000]) {
  const h = await notificationWorkerFixture();
  try {
   const organizations = Array.from({ length: count - 1 }, () => ({ id: randomUUID(), name: 'Synthetic tenant benchmark' }));
   if (organizations.length) {
    await h.prisma.organization.createMany({ data: organizations });
    await h.prisma.organizationMember.createMany({ data: organizations.map(row => ({ organizationId: row.id, userId: h.recipient.user.id, role: 'OWNER' })) });
   }
   const ids = [...organizations.map(row => row.id), h.recipient.organization.id];
   await h.prisma.inventoryItem.createMany({ data: ids.map(organizationId => ({ id: randomUUID(), organizationId,
    name: 'Synthetic tenant benchmark item', sku: randomUUID(), purchasePriceMinor: '100', salePriceMinor: '200', minimumQuantity: 1 })) });
   cases.push({ count, url: h.url });
  } finally { await h.close(); }
 }
 fs.writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
} else cases = JSON.parse(fs.readFileSync(file));
const day = phase === 'before' ? '2030-01-01' : '2030-01-02', samples = [];
for (const row of cases) {
 const url = new URL(row.url), configured = new URL(runtime.TEST_DATABASE_URL);
 assert.ok(url.host === configured.host && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/ustadesk_test');
 assert.match(url.searchParams.get('schema') ?? '', /^test_run_[a-f0-9]{32}$/);
 const db = new PrismaClient({ datasources: { db: { url: row.url } }, log: [{ emit: 'event', level: 'query' }] });
 let queries = 0, maxRows = 0, pages = 0; const visited = new Set();
 db.$on('query', () => queries++);
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'Organization' && operation === 'findMany') {
   maxRows = Math.max(maxRows, result.length); pages++;
   for (const org of result) { assert.ok(!visited.has(org.id)); visited.add(org.id); }
  }
  return result;
 } } });
 try {
  await db.$connect();
  for (const repeat of [false, true]) {
   queries = 0; maxRows = 0; pages = 0; visited.clear();
   const start = performance.now();
   await enqueueScheduledNotifications(reader, new Date(day + 'T00:00:00Z'));
   const sample = { tenants: row.count, repeat, elapsedMs: +(performance.now() - start).toFixed(2), queries, pages, maxOrganizationRowsPerResult: maxRows };
   assert.equal(visited.size, row.count);
   sample.events = await db.notificationEvent.count({ where: { kind: 'LOW_STOCK', dedupKey: { endsWith: ':' + day } } });
   assert.equal(sample.events, row.count); samples.push(sample);
  }
  if (phase === 'after' && row.count === 1000) {
   const plan = await db.$queryRaw`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM "Organization" ORDER BY id LIMIT 100`;
   fs.writeFileSync(path.join(evidence, 'organization-page-plan.json'), JSON.stringify(plan, null, 2));
  }
 } finally { await db.$disconnect(); }
}
fs.writeFileSync(path.join(evidence, phase + '-tenant-benchmark.json'), JSON.stringify({ phase, samples, note: 'Same synthetic tenants/items, fresh UTC day after; no heap or production SLA claim' }, null, 2));
console.log(JSON.stringify(samples));
