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
// The schema preparer still enforces a dedicated loopback ustadesk_test DB.
const testUrl = isolatedTestUrl(process.env.TEST_DATABASE_URL || runtime.TEST_DATABASE_URL);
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
if (process.argv.includes('--approval') || process.argv.includes('--policies')) {
 approvalOrder = await call('POST', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic approval repair', assignedMemberId: membership.id, requestId: randomUUID() }, owner.data);
 await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'DIAGNOSIS' }, owner.data);
 const estimate = await call('POST', '/estimates', { repairOrderId: approvalOrder.id, items: [{ type: 'LABOR', description: 'Synthetic approval labor', quantity: 1, unitPriceMinor: 12345 }], risk: 'Synthetic risk', expiresAt: new Date(Date.now() + 172800000).toISOString() }, owner.data);
 await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'AWAITING_APPROVAL' }, owner.data);
 if (process.argv.includes('--policies')) {
  const challenge = await call('POST', '/approvals', { repairOrderId: approvalOrder.id, estimateId: estimate.id, version: estimate.version, requestId: randomUUID() }, owner.data);
  const response = await fetch(origin + '/api/v1/public/approvals/' + challenge.id + '/decision', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Approval-Token': challenge.token }, body: JSON.stringify({ version: estimate.version, requestId: randomUUID(), decision: 'REJECT', confirmed: true }) });
  if (!response.ok) throw new Error('Native policy rejection fixture failed');
 }
}

let dropNextPayment = false;
const paymentRequests = [], transitionRequests = [], tunnels = new Set();
const proxy = http.createServer((req, res) => {
 const payment = req.method === 'POST' && req.url === '/api/v1/payments';
 const upstream = http.request({ host: '127.0.0.1', port: 3105, path: req.url, method: req.method, headers: req.headers }, response => {
  if (req.method === 'POST' && approvalOrder && req.url === '/api/v1/repairs/' + approvalOrder.id + '/transitions') transitionRequests.push({ status: response.statusCode });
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
const manualRequestId = randomUUID();
const control = http.createServer(async (req, res) => { try {
 if (req.method === 'POST' && req.url === '/drop-next-payment') dropNextPayment = true;
 else if (approvalOrder && process.argv.includes('--policies') && req.method === 'POST' && req.url === '/record-verbal') {
  const estimate = (await call('GET', '/repairs/' + approvalOrder.id + '/estimates?page=1&pageSize=20', undefined, owner.data)).items[0];
  const customer = (await call('GET', '/repairs/' + approvalOrder.id + '/approvals?page=1&pageSize=20', undefined, owner.data)).items.find(row => row.decision);
  await call('POST', '/approvals/manual', { repairOrderId: approvalOrder.id, estimateId: estimate.id, version: estimate.version, requestId: manualRequestId, ...(customer ? { customerDecisionId: customer.id } : {}), comment: 'Synthetic NEW verbal agreement after customer rejection' }, owner.data);
 } else if (approvalOrder && process.argv.includes('--policies') && req.method === 'POST' && req.url === '/prepare-ready') {
  let current = await call('GET', '/repairs/' + approvalOrder.id, undefined, owner.data);
  if (current.status === 'IN_REPAIR') { await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'QUALITY_CHECK' }, owner.data); current = await call('GET', '/repairs/' + approvalOrder.id, undefined, owner.data); }
  if (current.status === 'QUALITY_CHECK') await call('POST', '/repairs/' + approvalOrder.id + '/transitions', { status: 'READY' }, owner.data);
  else if (current.status !== 'READY') throw new Error('Native policy repair not ready for quality check');
 } else if (req.method !== 'GET' || req.url !== '/state') { res.writeHead(404).end(); return; }
 const payments = await api.prisma.payment.findMany({ where: { repairOrderId: order.id }, select: { id: true, amountMinor: true } });
 const approvals = approvalOrder ? await api.prisma.customerApproval.findMany({ where: { repairOrderId: approvalOrder.id }, select: { id: true, decision: true, revokedAt: true, expiresAt: true } }) : [];
 const manualApprovals = approvalOrder ? await api.prisma.manualApproval.findMany({ where: { repairOrderId: approvalOrder.id }, select: { id: true, actorId: true, customerDecisionId: true, version: true } }) : [];
 const current = approvalOrder ? await call('GET', '/repairs/' + approvalOrder.id, undefined, owner.data) : null;
 const policyHistory = approvalOrder ? await api.prisma.repairStatusHistory.findMany({ where: { repairOrderId: approvalOrder.id }, select: { toStatus: true, reason: true } }) : [];
 res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ payments, paymentRequests, approvals, manualApprovals, transitionRequests, policyStatus: current?.status, approvalRequirement: current?.approvalRequirement, policyHistory }));
 } catch { res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Synthetic fixture operation failed' })); }
});
await new Promise(resolve => control.listen(3106, '127.0.0.1', resolve));
fs.writeFileSync(path.join(evidence, 'fixture.json'), JSON.stringify({ pid: process.pid, schema: new URL(testUrl).searchParams.get('schema'), owner: { email: owner.email, password }, technician: { email: foreign.email, password, organization: owner.data.organization.name, ownOrganization: foreign.data.organization.name }, order: { id: order.id, number: order.number }, assigned: { id: assigned.id, number: assigned.number }, ...(approvalOrder ? { approvalOrder: { id: approvalOrder.id, number: approvalOrder.number } } : {}) }), { mode: 0o600 });
let closing;
const close = () => closing ??= (async () => { tunnels.forEach(socket => socket.destroy()); proxy.closeAllConnections(); control.closeAllConnections(); await Promise.all([new Promise(resolve => proxy.close(resolve)), new Promise(resolve => control.close(resolve))]); await api.shutdown(); })();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { close().catch(() => { process.exitCode = 1; }); });
console.log('MOBILE_FIXTURE_READY: isolated test schema, loopback services, synthetic data');
