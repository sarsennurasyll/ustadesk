// Owned local test DB only. Compare the same paginated stock history before/after.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { PrismaClient, Prisma } from '@prisma/client';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { crmHarness } from '../integration/crm.js';
import { reconciliationFixture } from '../integration/reconciliation-fixture.js';
import { createReportService } from '../../services/api/src/modules/reports/service.js';
const evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(process.cwd(), '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase)); fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const stateFile = path.join(evidence, 'private-stock-benchmark.json');
let state;
if (phase === 'before') {
 assert.ok(!fs.existsSync(stateFile), 'Preserve the original fixture');
 const url = isolatedTestUrl(runtime.TEST_DATABASE_URL); await prepareTestSchema(url);
 Object.assign(process.env, runtime, { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url });
 state = { schema: new URL(url).searchParams.get('schema'), cases: [] };
 for (const [items, cycles, page, pageSize] of [[0, 0, 1, 5], [1, 0, 1, 5], [1, 100, 1, 5], [1, 1000, 1, 5], [25, 10, 2, 5]]) {
  const h = await crmHarness();
  try { const f = await reconciliationFixture(h.prisma, h.actor, items, cycles); state.cases.push({ items, cycles, page, pageSize, actor: h.actor, expected: f.expected.slice((page - 1) * pageSize, page * pageSize) }); }
  finally { await h.close(); }
 }
 fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
} else {
 state = JSON.parse(fs.readFileSync(stateFile)); assert.match(state.schema, /^test_run_[a-f0-9]{32}$/);
 const url = new URL(runtime.TEST_DATABASE_URL); url.searchParams.set('schema', state.schema);
 Object.assign(process.env, runtime, { NODE_ENV: 'test', DATABASE_URL: url.href, TEST_DATABASE_URL: url.href });
}
const db = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] });
let queries = [], returned = [];
db.$on('query', event => queries.push({ query: event.query, params: event.params }));
const traced = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
 const result = await query(args);
 if ((model === 'InventoryItem' && operation === 'findMany') || (!model && operation === '$queryRaw')) returned.push({ rows: result.length, bytes: Buffer.byteLength(JSON.stringify(result)) });
 return result;
} } });
const service = createReportService(traced, runtime.JWT_ACCESS_SECRET), samples = [];
try {
 for (const c of state.cases) {
  const read = () => service.reconciliation('Bearer ' + c.actor.accessToken, { page: c.page, pageSize: c.pageSize });
  const expected = { items: c.expected, pagination: { page: c.page, pageSize: c.pageSize, total: c.items } };
  assert.deepEqual(await read(), expected);
  const timings = []; global.gc?.(); const heap = process.memoryUsage().heapUsed; returned = []; queries = [];
  for (let i = 0; i < 15; i++) { const start = performance.now(); assert.deepEqual(await read(), expected); timings.push(performance.now() - start); }
  timings.sort((a, b) => a - b);
  samples.push({ items: c.items, cyclesPerItem: c.cycles, page: c.page, pageSize: c.pageSize, runs: 15, p50Ms: +timings[7].toFixed(2), p95Ms: +timings[14].toFixed(2), queries: queries.length, returnedRows: returned.reduce((n, r) => n + r.rows, 0), returnedBytes: returned.reduce((n, r) => n + r.bytes, 0), heapDeltaBytes: process.memoryUsage().heapUsed - heap });
  fs.writeFileSync(path.join(evidence, phase + '-stock-queries-' + samples.length + '.json'), JSON.stringify(queries));
 }
 if (phase === 'after') {
  const { reconciliationQuery } = await import('../../services/api/src/modules/reports/reconciliation-query.js');
  for (const index of [3, 4]) {
   const c = state.cases[index];
   const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${reconciliationQuery(c.actor.organization.id, c.expected.map(item => item.id))}`);
   fs.writeFileSync(path.join(evidence, 'stock-plan-' + index + '.json'), JSON.stringify(plan, null, 2));
  }
 }
 fs.writeFileSync(path.join(evidence, phase + '-stock-benchmark.json'), JSON.stringify({ phase, samples }, null, 2));
 console.log(JSON.stringify(samples));
} finally { await db.$disconnect(); }
