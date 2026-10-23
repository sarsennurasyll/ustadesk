import { randomUUID, createHash } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { portalHarness } from '../integration/portal-approval.js';
import { trackingQr, trackingUrl } from '../../apps/customer-web/src/model.js';
import { decisionAttempt } from '../../apps/customer-web/src/approval.js';
let h;
beforeAll(async () => { h = await portalHarness(); });
afterAll(async () => h?.close());
const payload = row => decisionAttempt(null, row.version, 'APPROVE', '', randomUUID).payload;
it('view never confirms the estimate or writes a decision audit', async () => {
 const { row, order } = await h.draft();
 expect((await h.publicCall(row)).body.data.decision).toBeNull();
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'APPROVAL_DECIDED' } })).toBe(0);
});
it('records explicit consent and returns the same receipt for exact retries', async () => {
 const { row } = await h.draft(), input = payload(row);
 const result = await h.publicCall(row, 'post', input);
 expect(result.status).toBe(200);
 expect(result.body.data.decidedAt).toBeTruthy();
 expect((await h.publicCall(row, 'post', input)).body).toEqual(result.body);
});
it('rejects replay with another decision or request identity', async () => {
 const { row } = await h.draft(), input = payload(row);
 expect((await h.publicCall(row, 'post', input)).status).toBe(200);
 expect((await h.publicCall(row, 'post', { ...input, decision: 'REJECT' })).status).toBe(409);
 expect((await h.publicCall(row, 'post', { ...input, requestId: randomUUID() })).status).toBe(409);
});
it('rejects a superseded estimate challenge', async () => {
 const { row, order } = await h.draft();
 expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS', reason: 'Synthetic revision' })).status).toBe(200);
 expect((await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'PART', description: 'Synthetic revised part', quantity: 1, unitPriceMinor: 500 }], expiresAt: new Date(Date.now() + 86400000).toISOString() })).status).toBe(201);
 expect((await h.publicCall(row, 'post', payload(row))).body.error.code).toBe('STALE_VERSION');
});
it('rejects expired and revoked challenges without changing the decision', async () => {
 const { row } = await h.draft();
 await h.prisma.customerApproval.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await h.publicCall(row, 'post', payload(row))).body.error.code).toBe('APPROVAL_EXPIRED');
 expect((await h.call(h.actor, 'post', `/approvals/${row.id}/revoke`, {})).status).toBe(200);
 expect((await h.publicCall(row)).body.error.code).toBe('APPROVAL_REVOKED');
 expect((await h.prisma.customerApproval.findUnique({ where: { id: row.id } })).decision).toBeNull();
});
it('keeps tracking capability read-only and public fields allowlisted', async () => {
 const { row, order } = await h.draft();
 const link = (await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {})).body.data;
 const response = await h.call(null, 'get', '/public/tracking/' + link.token);
 expect(Object.keys(response.body.data).sort()).toEqual(['device', 'orderNumber', 'status']);
 expect((await h.publicCall({ ...row, token: link.token }, 'post', payload(row))).status).toBe(404);
 expect(response.headers['referrer-policy']).toBe('no-referrer');
});
it('persists random tracking hashes and enforces scope/expiry/revocation', async () => {
 const { order } = await h.draft();
 const link = (await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {})).body.data;
 const where = { tokenHash: createHash('sha256').update(link.token).digest('hex') };
 expect((await h.prisma.publicTrackingToken.findUnique({ where })).scope).toBe('TRACKING_READ');
 await h.prisma.publicTrackingToken.update({ where, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await h.call(null, 'get', '/public/tracking/' + link.token)).status).toBe(404);
 await h.prisma.publicTrackingToken.update({ where, data: { expiresAt: new Date(Date.now() + 100000), scope: 'APPROVAL' } });
 expect((await h.call(null, 'get', '/public/tracking/' + link.token)).status).toBe(404);
 await h.prisma.publicTrackingToken.update({ where, data: { scope: 'TRACKING_READ' } });
 expect((await h.call(h.actor, 'delete', `/repairs/${order.id}/tracking-links/${link.token}`)).status).toBe(204);
 expect((await h.call(null, 'get', '/public/tracking/' + link.token)).status).toBe(404);
});
it('decodes customer QR without staff identifiers or PII', async () => {
 const token = 'a'.repeat(64), data = await trackingQr('https://portal.example.test', token);
 const pixels = await sharp(Buffer.from(data.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
 expect(jsQR(new Uint8ClampedArray(pixels.data), pixels.info.width, pixels.info.height).data).toBe(trackingUrl('https://portal.example.test', token));
 expect(() => trackingUrl('javascript:alert(1)', token)).toThrow();
});
it('generates six real PDFs with embedded fonts and RU/KK text', async () => {
 const { order } = await h.draft();
 expect((await h.call(h.actor, 'post', `/repairs/${order.id}/transitions`, { status: 'DIAGNOSIS', reason: 'Synthetic diagnostic source' })).status).toBe(200);
 expect((await h.call(h.actor, 'post', '/diagnostics', { repairOrderId: order.id, findings: 'Құрылғы — диагностика', outcome: 'REPAIRABLE' })).status).toBe(201);
 for (const [index, type] of ['INTAKE', 'DIAGNOSTIC', 'ESTIMATE', 'WORK_COMPLETION', 'DELIVERY', 'WARRANTY'].entries()) {
  const issued = await h.call(h.actor, 'post', '/documents', { repairOrderId: order.id, type, locale: index % 2 ? 'kk' : 'ru' });
  expect(issued.status).toBe(201);
  const response = await h.call(h.actor, 'get', `/documents/${issued.body.data.id}/download`);
  expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
  expect(response.body.toString('latin1')).toMatch(/\/FontFile[23]/);
  const task = getDocument({ data: new Uint8Array(response.body), useSystemFonts: false, isEvalSupported: false });
  try { const pdf = await task.promise; expect(pdf.numPages).toBeGreaterThan(0); expect((await (await pdf.getPage(1)).getTextContent()).items.map(item => item.str).join('')).toContain(order.number); } finally { await task.destroy(); }
 }
}, 30000);
it('denies foreign/private document downloads and unprivileged publication', async () => {
 const { order } = await h.draft();
 const doc = (await h.call(h.actor, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE' })).body.data;
 expect((await h.call(h.actor, 'get', `/documents/${doc.id}`)).body.data.id).toBe(doc.id);
 expect((await h.call(h.foreign, 'get', `/documents/${doc.id}`)).status).toBe(404);
 expect((await h.call(null, 'get', `/documents/${doc.id}`)).status).toBe(401);
 expect((await h.call(h.technician, 'get', `/documents/${doc.id}`)).status).toBe(403);
 expect((await h.call(h.foreign, 'get', `/documents/${doc.id}/download`)).status).toBe(404);
 expect((await h.call(h.technician, 'get', `/documents/${doc.id}/download`)).status).toBe(403);
 const token = (await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {})).body.data.token;
 expect((await h.call(null, 'get', `/public/tracking/${token}/portal/documents/${doc.id}`)).status).toBe(404);
 expect((await h.call(h.foreign, 'patch', `/repairs/${order.id}/portal-files/documents/${doc.id}`, { visible: true })).status).toBe(404);
});
it('shows deadline, explicit workshop contact and status history without private comments', async () => {
 const { order } = await h.draft();
 expect((await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', publicContact: 'Workshop: contact@example.test' })).status).toBe(200);
 const token = (await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {})).body.data.token;
 const response = await h.call(null, 'get', `/public/tracking/${token}/portal/details`);
 expect(response.status).toBe(200);
 expect(response.body.data.workshop.contact).toBe('Workshop: contact@example.test');
 expect(Object.keys(response.body.data).sort()).toEqual(['expectedAt', 'history', 'workshop']);
 expect(response.body.data.history.length).toBeGreaterThan(0);
 expect(Object.keys(response.body.data.history[0]).sort()).toEqual(['createdAt', 'toStatus']);
 expect((await h.call(null, 'get', `/public/tracking/${'0'.repeat(64)}/portal/details`)).status).toBe(404);
});
