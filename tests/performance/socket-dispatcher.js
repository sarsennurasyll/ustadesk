// Real local PostgreSQL + Socket.IO. Same persisted principals for both phases.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Prisma, PrismaClient } from '@prisma/client';
import jwt from 'jsonwebtoken';
import { io } from 'socket.io-client';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';

const root = process.cwd(), evidence = path.resolve(process.argv[2] ?? ''), phase = process.argv[3];
assert.ok(evidence.startsWith(path.join(root, '.codex-progress/tmp/')));
assert.ok(['before', 'after'].includes(phase));
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync('.codex-progress/runtime.env', 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
const privateFile = path.join(evidence, 'private-socket-fixture.json');
let state, url;
if (phase === 'before') {
 assert.ok(!fs.existsSync(privateFile), 'Baseline must not be overwritten');
 url = isolatedTestUrl(runtime.TEST_DATABASE_URL); await prepareTestSchema(url);
 state = { schema: new URL(url).searchParams.get('schema'), actors: [] };
} else {
 state = JSON.parse(fs.readFileSync(privateFile)); assert.match(state.schema, /^test_run_[a-f0-9]{32}$/);
 const parsed = new URL(runtime.TEST_DATABASE_URL); parsed.searchParams.set('schema', state.schema); url = parsed.href;
}
Object.assign(process.env, runtime, { NODE_ENV: 'test', DATABASE_URL: url, TEST_DATABASE_URL: url });
const implementation = process.argv[4] ? path.resolve(process.argv[4]) : path.join(root, 'services/api/src/modules/synchronization/socket.js');
assert.ok(implementation.startsWith(root + path.sep));
const { attachSynchronization } = await import(pathToFileURL(implementation));
const db = new PrismaClient({ datasources: { db: { url } }, log: [{ emit: 'event', level: 'query' }] });
let queries = [];
db.$on('query', event => queries.push(event));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
 if (phase === 'before') {
  const organization = await db.organization.create({ data: { name: 'Synthetic socket benchmark' } });
  for (let i = 0; i < 129; i++) {
   const user = await db.user.create({ data: { name: 'Synthetic socket benchmark', email: `socket-benchmark-${randomUUID()}@example.test`, passwordHash: 'placeholder-unused-password-hash' } });
   const member = await db.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'ADMINISTRATOR' } });
   const session = await db.session.create({ data: { membershipId: member.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600000) } });
   const accessToken = jwt.sign({ sid: session.id, type: 'access' }, runtime.JWT_ACCESS_SECRET, { subject: user.id, issuer: 'ustadesk', audience: 'ustadesk-api', expiresIn: '1h' });
   state.actors.push({ accessToken });
  }
  fs.writeFileSync(privateFile, JSON.stringify(state), { mode: 0o600 });
 }
 const samples = [];
 for (const clients of [1, 5, 129]) {
  const server = createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const close = attachSynchronization(server, { prisma: db, secret: runtime.JWT_ACCESS_SECRET });
  const sockets = [];
  try {
   await Promise.all(state.actors.slice(0, clients).map(async actor => {
    const socket = io(`http://127.0.0.1:${server.address().port}`, { auth: actor, transports: ['websocket'], reconnection: false, autoConnect: false });
    sockets.push(socket); const ready = once(socket, 'sync:ready'); socket.connect(); await ready;
   }));
   await pause(2000); queries = [];
   const start = performance.now(); await pause(5000); const durationMs = performance.now() - start;
   assert.ok(sockets.every(socket => socket.connected));
   const observed = queries.slice();
   samples.push({ clients, windowMs: +durationMs.toFixed(2), queries: observed.length, queriesPerSecond: +(observed.length * 1000 / durationMs).toFixed(2), summedDatabaseDurationMs: observed.reduce((sum, event) => sum + event.duration, 0) });
   if (phase === 'after' && clients === 5) {
    for (const name of ['notifications', 'intakes']) {
     const event = observed.find(event => event.query.includes(`sync-${name}`)); assert.ok(event);
     const values = JSON.parse(event.params), indices = [...event.query.matchAll(/\$(\d+)/g)].map(match => Number(match[1]) - 1);
     const sql = Prisma.sql(event.query.split(/\$\d+/g), ...indices.map(index => values[index]));
     const plan = await db.$queryRaw(Prisma.sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
     fs.writeFileSync(path.join(evidence, name + '-plan.json'), JSON.stringify(plan, null, 2));
    }
   }
  } finally { for (const socket of sockets) socket.disconnect(); await close(); }
 }
 fs.writeFileSync(path.join(evidence, phase + '-socket-benchmark.json'), JSON.stringify({ phase, pollMs: 1000, samples, note: 'Local synthetic idle clients; excludes handshakes, same schema/principals; no production capacity claim' }, null, 2));
 console.log(JSON.stringify(samples));
} finally { await db.$disconnect(); }
