// Local before/after measurement, no CI latency threshold or production URLs.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { PrismaClient } from '@prisma/client';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { crmHarness } from '../integration/crm.js';
import { financialFixture } from '../integration/financial-fixture.js';
import { createReportService, financialTotals } from '../../services/api/src/modules/reports/service.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? '');
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
const phase = process.argv[3]; assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const stateFile = path.join(evidence, 'private-benchmark.json');
let state;
if (phase === 'before') {
 assert.ok(!fs.existsSync(stateFile), 'Do not overwrite the baseline fixture');
 const url = isolatedTestUrl(runtime.TEST_DATABASE_URL); await prepareTestSchema(url);
 Object.assign(process.env, runtime, { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url });
 state = { schema: new URL(url).searchParams.get('schema'), cases: [] };
 for (const size of [0, 100, 1000]) {
  const h = await crmHarness();
  try { const fixture = await financialFixture(h.prisma, h.actor, size); state.cases.push({ size, actor: h.actor, expected: financialTotals(fixture.expected) }); }
  finally { await h.close(); }
 }
 fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
} else {
 state = JSON.parse(fs.readFileSync(stateFile)); assert.match(state.schema, /^test_run_[a-f0-9]{32}$/);
 const url = new URL(runtime.TEST_DATABASE_URL); url.searchParams.set('schema', state.schema);
 Object.assign(process.env, runtime, { NODE_ENV: 'test', DATABASE_URL: url.href, TEST_DATABASE_URL: url.href });
}
const db = new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] });
let queries = [], returns = [];
db.$on('query', event => { queries.push({ query: event.query, params: event.params }); });
const traced = db.$extends({ query: { async $allOperations({ model, operation, args, query }) {
 const result = await query(args);
 if ((model === 'RepairOrder' && operation === 'findMany') || (!model && operation === '$queryRaw')) returns.push({ rows: Array.isArray(result) ? result.length : 1, bytes: Buffer.byteLength(JSON.stringify(result)) });
 return result;
} } });
const service = createReportService(traced, runtime.JWT_ACCESS_SECRET), samples = [];
try {
 for (const row of state.cases) {
  const header = 'Bearer ' + row.actor.accessToken;
  assert.deepEqual(await service.financial(header), { currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...row.expected });
  const timings = []; global.gc?.(); const heap = process.memoryUsage().heapUsed; queries = []; returns = [];
  for (let i = 0; i < 15; i++) {
   const start = performance.now(), data = await service.financial(header);
   assert.deepEqual(data, { currency: 'KZT', scope: 'LIFETIME', model: 'DELIVERED_REVENUE_PARTS_COST', ...row.expected }); timings.push(performance.now() - start);
  }
  timings.sort((a, b) => a - b);
  samples.push({ orders: row.size, runs: 15, p50Ms: +timings[7].toFixed(2), p95Ms: +timings[14].toFixed(2), queries: queries.length, returnedRows: returns.reduce((n, r) => n + r.rows, 0), returnedBytes: returns.reduce((n, r) => n + r.bytes, 0), heapDeltaBytes: process.memoryUsage().heapUsed - heap });
  fs.writeFileSync(path.join(evidence, phase + '-queries-' + row.size + '.json'), JSON.stringify(queries));
 }
 if (phase === 'after') {
  const { Prisma } = await import('@prisma/client');
  const { financialQuery } = await import('../../services/api/src/modules/reports/financial-query.js');
  const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${financialQuery(state.cases.at(-1).actor.organization.id)}`);
  fs.writeFileSync(path.join(evidence, 'financial-plan.json'), JSON.stringify(plan, null, 2));
 }
 fs.writeFileSync(path.join(evidence, phase + '-benchmark.json'), JSON.stringify({ phase, samples, note: 'Local synthetic workload; latency/heap descriptive, returned rows/bytes exclude authentication' }, null, 2));
 console.log(JSON.stringify(samples));
} finally { await db.$disconnect(); }
