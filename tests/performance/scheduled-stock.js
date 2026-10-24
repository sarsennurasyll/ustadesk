// Same synthetic inventory/recipients; fresh UTC day, never reset outbox history.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { PrismaClient, Prisma } from '@prisma/client';
import { scheduledStockFixture } from '../integration/scheduled-stock-fixture.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
Object.assign(process.env, runtime, { NODE_ENV: 'test' });
const implementation = process.argv[4] ? path.resolve(process.argv[4]) : path.join(root, 'services/api/src/modules/notifications/scheduled.js');
assert.ok(implementation.startsWith(root + path.sep));
const { enqueueScheduledNotifications } = await import(pathToFileURL(implementation));
const file = path.join(evidence, 'private-scheduled-fixture.json');
let cases;
if (phase === 'before') {
 assert.ok(!fs.existsSync(file), 'Baseline must not be overwritten'); cases = [];
 for (const count of [0, 100, 1000, 3000]) {
  const h = await scheduledStockFixture(count);
  try { await h.addMember('ADMINISTRATOR'); cases.push({ count, url: h.url, organizationId: h.recipient.organization.id }); }
  finally { await h.close(); }
 }
 fs.writeFileSync(file, JSON.stringify(cases), { mode: 0o600 });
} else cases = JSON.parse(fs.readFileSync(file));
const date = phase === 'before' ? new Date('2030-01-01T00:00:00Z') : new Date('2030-01-02T00:00:00Z');
const samples = [];
for (const row of cases) {
 const url = new URL(row.url), current = new URL(runtime.TEST_DATABASE_URL);
 assert.ok(url.host === current.host && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/ustadesk_test');
 assert.match(url.searchParams.get('schema') ?? '', /^test_run_[a-f0-9]{32}$/);
 const db = new PrismaClient({ datasources: { db: { url: row.url } }, log: [{ emit: 'event', level: 'query' }] });
 let queries = 0, returnedInventoryRows = 0, acquired, released;
 db.$on('query', event => { queries++; if (['COMMIT', 'ROLLBACK'].includes(event.query)) released = performance.now(); });
 const traced = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
  const result = await query(args);
  if (!model && operation === '$queryRaw' && acquired === undefined) acquired = performance.now();
  if (model === 'InventoryItem' && operation === 'findMany') returnedInventoryRows += result.length;
  return result;
 } } });
 try {
  await db.$connect();
  for (const repeat of [false, true]) {
   queries = 0; returnedInventoryRows = 0; acquired = undefined; released = undefined;
   const start = performance.now(); let errorCode = null;
   try { await enqueueScheduledNotifications(traced, date); }
   catch (error) {
    errorCode = error.code ?? 'UNKNOWN';
    fs.writeFileSync(path.join(evidence, `${phase}-${row.count}-${repeat ? 'repeat' : 'first'}-error.txt`), String(error), { mode: 0o600 });
   }
   const elapsedMs = performance.now() - start;
   const sample = { items: row.count, recipients: 2, repeat, elapsedMs: +elapsedMs.toFixed(2), observedLockMs: acquired && released ? +(released - acquired).toFixed(2) : null, queries, returnedInventoryRows, errorCode };
   const actual = await db.notificationEvent.count({ where: { dedupKey: { endsWith: ':' + date.toISOString().slice(0, 10) }, kind: 'LOW_STOCK' } });
   assert.equal(actual, errorCode ? 0 : row.count * 2);
   sample.events = actual; samples.push(sample);
  }
  if (phase === 'after' && row.count === 1000) {
   const { lowStockCandidates } = await import('../../services/api/src/modules/notifications/scheduled-stock.js');
   const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${lowStockCandidates(row.organizationId, date.toISOString().slice(0, 10))}`);
   fs.writeFileSync(path.join(evidence, 'low-stock-plan.json'), JSON.stringify(plan, null, 2));
  }
 } finally { await db.$disconnect(); }
}
fs.writeFileSync(path.join(evidence, phase + '-scheduled-benchmark.json'), JSON.stringify({ phase, samples, note: 'Same stock/recipients; next UTC day for equivalent inserts; observed lock includes client-side instrumentation, not server-only timings' }, null, 2));
console.log(JSON.stringify(samples));
