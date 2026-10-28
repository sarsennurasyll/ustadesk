// Local Android regression fixture; never reads development data or publishes.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { startServer } from '../../services/api/src/server.js';

const root = process.cwd();
const evidence = path.resolve(process.argv[2] ?? '.local/tmp/mobile-native');
if (!evidence.startsWith(path.join(root, '.local/tmp/'))) throw new Error('Workspace tmp required');
fs.mkdirSync(evidence, { recursive: true, mode: 0o700 });
const runtime = Object.fromEntries(fs.readFileSync(path.join(root, '.local/runtime.env'), 'utf8').trim().split('\n').map(row => [row.slice(0, row.indexOf('=')), row.slice(row.indexOf('=') + 1)]));
const testUrl = isolatedTestUrl(runtime.TEST_DATABASE_URL);
await prepareTestSchema(testUrl);
Object.assign(process.env, runtime, { DATABASE_URL: testUrl, TEST_DATABASE_URL: testUrl, NODE_ENV: 'test', PORTAL_ORIGIN: 'http://127.0.0.1:4174', NOTIFICATIONS_EXTERNAL_ENABLED: 'false', S3_BUCKET: 'ustadesk-native-' + randomUUID() });
const api = await startServer({ ...process.env, HOST: '127.0.0.1', PORT: 3105, LOG_LEVEL: 'silent' });
const origin = 'http://127.0.0.1:3105';
async function call(method, url, body, actor) {
 const response = await fetch(origin + '/api/v1' + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(actor ? { Authorization: 'Bearer ' + actor.accessToken } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
 if (!response.ok) throw new Error('Native fixture HTTP ' + response.status);
 return response.status === 204 ? null : (await response.json()).data;
}
const password = 'placeholder-native-password';
const register = async label => {
 const email = `native-${randomUUID()}@example.test`;
 return { email, password, data: await call('POST', '/auth/register', { email, password, name: 'Synthetic ' + label, organizationName: 'Synthetic Native ' + label }) };
};
const owner = await register('Owner'), foreign = await register('Technician');
const membership = await api.prisma.organizationMember.create({ data: { userId: foreign.data.user.id, organizationId: owner.data.organization.id, role: 'TECHNICIAN' } });
const customer = await call('POST', '/customers', { name: 'Synthetic Native Customer', phone: '+12025550199' }, owner.data);
const device = await call('POST', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Native', serialNumber: '490154203237518' }, owner.data);
const order = await call('POST', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic native repair', preliminaryPriceMinor: 10000, requestId: randomUUID() }, owner.data);
const assigned = await call('POST', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic assigned native repair', assignedMemberId: membership.id, requestId: randomUUID() }, owner.data);
let approvalOrder;
if (process.argv.includes('--approval')) {
 approvalOrder = await call('POST', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic approval repair', assignedMemberId: membership.id, requestId: randomUUID() }, owner.data);
 await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'DIAGNOSIS' }, owner.data);
 await call('POST', '/estimates', { repairOrderId: approvalOrder.id, items: [{ type: 'LABOR', description: 'Synthetic approval labor', quantity: 1, unitPriceMinor: 12345 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 172800000).toISOString() }, owner.data);
 await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'AWAITING_APPROVAL' }, owner.data);
}

let dropNextPayment = false;
const paymentRequests = [], tunnels = new Set();
const proxy = http.createServer((req, res) => {
 const payment = req.method === 'POST' && req.url === '/api/v1/payments';
 const upstream = http.request({ host: '127.0.0.1', port: 3105, path: req.url, method: req.method, headers: req.headers }, response => {
  if (payment) paymentRequests.push({ key: req.headers['idempotency-key'], status: response.statusCode });
  if (payment && dropNextPayment && response.statusCode === 201) {
   dropNextPayment = false; response.resume(); res.destroy(); return;
  }
  res.writeHead(response.statusCode, response.headers); response.pipe(res);
 });
 upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
 req.pipe(upstream);
});
proxy.on('upgrade', (req, socket, head) => {
 const upstream = net.connect(3105, '127.0.0.1', () => {
  upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${req.rawHeaders.reduce((text, item, i) => text + item + (i % 2 ? '\r\n' : ': '), '')}\r\n`);
  upstream.write(head); socket.pipe(upstream); upstream.pipe(socket);
 });
 tunnels.add(socket); socket.on('close', () => { tunnels.delete(socket); upstream.destroy(); });
 upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
});
await new Promise(resolve => proxy.listen(3104, '127.0.0.1', resolve));
const control = http.createServer(async (req, res) => {
 if (req.method === 'POST' && req.url === '/drop-next-payment') dropNextPayment = true;
 else if (req.method !== 'GET' || req.url !== '/state') { res.writeHead(404).end(); return; }
 const payments = await api.prisma.payment.findMany({ where: { repairOrderId: order.id }, select: { id: true, amountMinor: true } });
 const approvals = approvalOrder ? await api.prisma.customerApproval.findMany({ where: { repairOrderId: approvalOrder.id }, select: { id: true, decision: true, revokedAt: true, expiresAt: true } }) : [];
 res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ payments, paymentRequests, approvals }));
});
await new Promise(resolve => control.listen(3106, '127.0.0.1', resolve));
fs.writeFileSync(path.join(evidence, 'fixture.json'), JSON.stringify({ pid: process.pid, schema: new URL(testUrl).searchParams.get('schema'), owner: { email: owner.email, password }, technician: { email: foreign.email, password, organization: owner.data.organization.name, ownOrganization: foreign.data.organization.name }, order: { id: order.id, number: order.number }, assigned: { id: assigned.id, number: assigned.number }, ...(approvalOrder ? { approvalOrder: { id: approvalOrder.id, number: approvalOrder.number } } : {}) }), { mode: 0o600 });
let closing;
const close = () => closing ??= (async () => { tunnels.forEach(socket => socket.destroy()); proxy.closeAllConnections(); control.closeAllConnections(); await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => control.close(resolve))]); await api.shutdown(); })();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { close().catch(() => { process.exitCode = 1; }); });
console.log('MOBILE_FIXTURE_READY: isolated test schema, loopback services, synthetic data');
