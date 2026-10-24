// Real local inbox work. No reset, requeue of terminal events or external delivery.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { Prisma, PrismaClient } from '@prisma/client';
import { notificationWorkerFixture, pendingEvents } from '../integration/notification-worker-fixture.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
Object.assign(process.env, runtime, { NODE_ENV: 'test', NOTIFICATIONS_EXTERNAL_ENABLED: 'false' });
const module = process.argv[4] ? path.resolve(process.argv[4]) : path.join(root, 'services/api/src/modules/notifications/worker.js');
assert.ok(module.startsWith(root + path.sep));
const { startNotificationWorker } = await import(pathToFileURL(module));
const file = path.join(evidence, 'private-worker-fixture.json');
let cases;
if (phase === 'before') {
 assert.ok(!fs.existsSync(file), 'Baseline fixture already exists');
 cases = [];
 for (const count of [1, 25, 100]) {
  const h = await notificationWorkerFixture();
  try { cases.push({ count, url: h.url, recipient: h.recipient }); } finally { await h.close(); }
 }
 fs.writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
} else cases = JSON.parse(fs.readFileSync(file));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const samples = [];
for (const row of cases) {
 // Same schema/recipient, fresh equivalent immutable events in the second phase.
 const url = new URL(row.url), current = new URL(runtime.TEST_DATABASE_URL);
 assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.host === current.host && url.pathname === '/ustadesk_test');
 assert.match(url.searchParams.get('schema') ?? '', /^test_run_[a-f0-9]{32}$/);
 const db = new PrismaClient({ datasources: { db: { url: row.url } } });
 const worker = new PrismaClient({ datasources: { db: { url: row.url } }, log: [{ emit: 'event', level: 'query' }] });
 let stop, queries = [], completed = [];
 worker.$on('query', event => queries.push(event));
 try {
  assert.equal(await db.notificationEvent.count({ where: { state: { in: ['PENDING', 'RETRY', 'PROCESSING'] } } }), 0);
  const ids = await pendingEvents(db, row.recipient, row.count);
  const traced = worker.$extends({ query: { async $allOperations({ model, operation, args, query }) {
   const result = await query(args);
   if (model === 'NotificationEvent' && operation === 'update' && args.data.state === 'DELIVERED') completed.push(performance.now());
   return result;
  } } });
  const start = performance.now();
  stop = startNotificationWorker(traced, { error() { throw new Error('Benchmark worker failed'); } });
  const deadline = Date.now() + 60000;
  while (await db.notification.count({ where: { eventId: { in: ids } } }) !== row.count) {
   assert.ok(Date.now() < deadline, 'Queue did not drain before timeout'); await pause(10);
  }
  const drainMs = performance.now() - start;
  await stop(); stop = null;
  assert.equal(await db.notificationAttempt.count({ where: { eventId: { in: ids }, state: 'DELIVERED', number: 1 } }), row.count);
  assert.equal(await db.notificationEvent.count({ where: { id: { in: ids }, attempts: { gt: 1 } } }), 0);
  const offsets = completed.map(time => time - start).sort((a, b) => a - b);
  samples.push({ events: row.count, drainMs: +drainMs.toFixed(2), receiptsPerSecond: +(row.count * 1000 / drainMs).toFixed(2), p95TerminalWriteMs: +offsets[Math.ceil(offsets.length * 0.95) - 1].toFixed(2), queries: queries.length });
  if (phase === 'after' && row.count === 100) {
   const claim = queries.find(event => event.query.includes('NotificationEvent') && event.query.includes('SKIP LOCKED'));
   assert.ok(claim && claim.params === '[]');
   // Plan only: EXPLAIN ANALYZE would execute the FOR UPDATE claim read.
   const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (FORMAT JSON) ${Prisma.raw(claim.query)}`);
   fs.writeFileSync(path.join(evidence, 'claim-plan.json'), JSON.stringify(plan, null, 2));
  }
 } finally { await stop?.(); await worker.$disconnect(); await db.$disconnect(); }
}
fs.writeFileSync(path.join(evidence, phase + '-worker-benchmark.json'), JSON.stringify({ phase, samples, note: 'Local inbox only; same isolated schemas/recipients and equivalent fresh immutable events. Excludes external delivery; p95 is terminal-write observation, drain verifies committed receipts.' }, null, 2));
console.log(JSON.stringify(samples));
