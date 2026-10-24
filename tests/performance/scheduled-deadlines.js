import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { Prisma, PrismaClient } from '@prisma/client';
import { scheduledDeadlineFixture } from '../integration/scheduled-deadline-fixture.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
Object.assign(process.env, runtime, { NODE_ENV: 'test' });
const implementation = process.argv[4] ? path.resolve(process.argv[4]) : path.join(root, 'services/api/src/modules/notifications/scheduled.js');
assert.ok(implementation.startsWith(root + path.sep));
const { enqueueScheduledNotifications } = await import(pathToFileURL(implementation));
const file = path.join(evidence, 'private-deadline-fixture.json');
let cases;
if (phase === 'before') {
 assert.ok(!fs.existsSync(file), 'Baseline must not be overwritten'); cases = [];
 for (const count of [0, 100, 500, 1000]) {
  const h = await scheduledDeadlineFixture(count);
  try {
   await h.addMember('ADMINISTRATOR'); const technician = await h.addMember('TECHNICIAN');
   await h.prisma.repairOrder.updateMany({ data: { assignedMemberId: technician.id } });
   cases.push({ count, url: h.url, organizationId: h.recipient.organization.id });
  } finally { await h.close(); }
 }
 fs.writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
} else cases = JSON.parse(fs.readFileSync(file));
const now = new Date('2030-01-01T00:00:00Z'), cutoff = new Date(now.getTime() + 86400000), samples = [];
for (const row of cases) {
 const url = new URL(row.url), current = new URL(runtime.TEST_DATABASE_URL);
 assert.ok(url.host === current.host && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/ustadesk_test');
 assert.match(url.searchParams.get('schema') ?? '', /^test_run_[a-f0-9]{32}$/);
 const db = new PrismaClient({ datasources: { db: { url: row.url } }, log: [{ emit: 'event', level: 'query' }] });
 let queries = 0, maxRows = 0, repairBytes = 0, acquired, released;
 db.$on('query', event => { queries++; if (['COMMIT', 'ROLLBACK'].includes(event.query)) released = performance.now(); });
 const traced = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (!model && operation === '$queryRaw' && acquired === undefined) acquired = performance.now();
  if (model === 'RepairOrder' && ['findMany', 'findFirstOrThrow'].includes(operation)) {
   maxRows = Math.max(maxRows, Array.isArray(result) ? result.length : 1); repairBytes += Buffer.byteLength(JSON.stringify(result));
  }
  return result;
 } } });
 try {
  if (phase === 'after') {
   // Equivalent fresh deadline, same orders/assignment/recipients; no old events reset.
   await db.repairOrder.updateMany({ data: { expectedAt: new Date('2030-01-01T12:00:00.124Z') } });
  }
  await db.$connect();
  for (const repeat of [false, true]) {
   const suffix = phase === 'before' ? '.123Z' : '.124Z';
   const previousEvents = await db.notificationEvent.count({ where: { kind: 'DEADLINE', dedupKey: { endsWith: suffix } } });
   queries = 0; maxRows = 0; repairBytes = 0; acquired = undefined; released = undefined;
   const start = performance.now(); let errorCode = null;
   try { await enqueueScheduledNotifications(traced, now); }
   catch (error) { errorCode = error.code ?? 'UNKNOWN'; fs.writeFileSync(path.join(evidence, `${phase}-${row.count}-${repeat ? 'repeat' : 'first'}-error.txt`), String(error), { mode: 0o600 }); }
   const elapsedMs = performance.now() - start;
   const sample = { orders: row.count, recipients: 3, repeat, elapsedMs: +elapsedMs.toFixed(2), observedLockMs: acquired && released ? +(released - acquired).toFixed(2) : null, queries, maxRepairRowsPerResult: maxRows, returnedRepairBytes: repairBytes, errorCode };
   const events = await db.notificationEvent.count({ where: { kind: 'DEADLINE', dedupKey: { endsWith: suffix } } });
   assert.equal(events, errorCode ? previousEvents : row.count * 3); sample.events = events; samples.push(sample);
  }
  if (phase === 'after' && row.count === 1000) {
   const { deadlineCandidates } = await import('../../services/api/src/modules/notifications/scheduled-deadlines.js');
   const rows = await db.repairOrder.findMany({ take: 100, orderBy: { id: 'asc' }, select: { id: true, expectedAt: true } });
   const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${deadlineCandidates(row.organizationId, rows, cutoff)}`);
   fs.writeFileSync(path.join(evidence, 'deadline-candidates-plan.json'), JSON.stringify(plan, null, 2));
   const queryPlan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT "id", "expectedAt" FROM "RepairOrder" WHERE "organizationId"=${row.organizationId}::uuid
     AND "status" NOT IN ('DELIVERED','CANCELLED','DECLINED') AND "expectedAt"<=${cutoff}
     ORDER BY "id" LIMIT 100`);
   fs.writeFileSync(path.join(evidence, 'deadline-page-plan.json'), JSON.stringify(queryPlan, null, 2));
  }
 } finally { await db.$disconnect(); }
}
fs.writeFileSync(path.join(evidence, phase + '-deadline-benchmark.json'), JSON.stringify({ phase, samples, note: 'Same synthetic orders/recipients, fresh deadline+1ms; client-observed lock intervals; no production capacity claim' }, null, 2));
console.log(JSON.stringify(samples));
