import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { notificationWorkerFixture, pendingEvents } from '../integration/notification-worker-fixture.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
Object.assign(process.env, runtime, { NODE_ENV: 'test', NOTIFICATIONS_EXTERNAL_ENABLED: 'false' });
const implementation = path.resolve(process.argv[4] ?? 'services/api/src/modules/notifications/worker.js');
assert.ok(implementation.startsWith(root + path.sep));
const { startNotificationWorker } = await import(pathToFileURL(implementation));
const file = path.join(evidence, 'private-scan-delivery-fixture.json');
let cases;
if (phase === 'before') {
 assert.ok(!fs.existsSync(file), 'Baseline must not be overwritten'); cases = [];
 for (const count of [1, 100, 1000]) {
  const h = await notificationWorkerFixture();
  try {
   if (count > 1) await h.prisma.organization.createMany({ data: Array.from({ length: count - 1 }, () => ({ id: randomUUID(), name: 'Synthetic delivery latency tenant' })) });
   cases.push({ count, url: h.url, recipient: { organization: { id: h.recipient.organization.id }, member: { id: h.recipient.member.id } } });
  } finally { await h.close(); }
 }
 fs.writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
} else cases = JSON.parse(fs.readFileSync(file));
const samples = [], pause = ms => new Promise(resolve => setTimeout(resolve, ms));
for (const row of cases) {
 const url = new URL(row.url), configured = new URL(runtime.TEST_DATABASE_URL);
 assert.ok(url.host === configured.host && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/ustadesk_test');
 assert.match(url.searchParams.get('schema') ?? '', /^test_run_[a-f0-9]{32}$/);
 const observer = new PrismaClient({ datasources: { db: { url: row.url } } });
 const db = new PrismaClient({ datasources: { db: { url: row.url } }, log: [{ emit: 'event', level: 'query' }] });
 let stop, start, queries = 0, firstReceiptMs, lastReceiptMs, lastTenantReadMs; const visited = new Set(), errors = [];
 db.$on('query', () => queries++);
 const reader = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (model === 'RepairOrder' && operation === 'findMany') {
   visited.add(args.where.organizationId);
   if (visited.size === row.count) lastTenantReadMs = +(performance.now() - start).toFixed(2);
  }
  return result;
 } } });
 try {
  const previousReceipts = await observer.notification.count();
  const ids = await pendingEvents(observer, row.recipient, 100);
  await db.$connect(); start = performance.now();
  stop = startNotificationWorker(reader, { error: data => errors.push(data.code) });
  while (performance.now() - start < 30000) {
   const count = await observer.notification.count({ where: { eventId: { in: ids } } });
   const elapsed = +(performance.now() - start).toFixed(2);
   if (count && firstReceiptMs === undefined) firstReceiptMs = elapsed;
   if (count === ids.length && lastReceiptMs === undefined) lastReceiptMs = elapsed;
   if (lastReceiptMs !== undefined && visited.size === row.count) break;
   await pause(5);
  }
  await stop(); stop = null;
  assert.equal(visited.size, row.count); assert.notEqual(lastReceiptMs, undefined); assert.deepEqual(errors, []);
  assert.equal(await observer.notification.count(), previousReceipts + 100);
  assert.equal(await observer.notificationEvent.count({ where: { id: { in: ids }, state: 'DELIVERED', attempts: 1 } }), 100);
  samples.push({ tenants: row.count, backlog: 100, firstReceiptMs, lastReceiptMs, lastTenantReadMs, workerQueries: queries, receipts: 100 });
 } finally { await stop?.(); await db.$disconnect(); await observer.$disconnect(); }
}
fs.writeFileSync(path.join(evidence, phase + '-scan-delivery-benchmark.json'), JSON.stringify({ phase, samples, note: 'Same synthetic tenants; fresh 100-event backlog per phase; real committed receipt polling, no external delivery or production SLA' }, null, 2));
console.log(JSON.stringify(samples));
