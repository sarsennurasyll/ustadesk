import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import sharp from 'sharp';
import jsQR from 'jsqr';
import { repairHarness } from '../integration/repair-workplace.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { trackingQr, trackingUrl } from '../../apps/customer-web/src/model.js';
let h, order, token, photo, document;
beforeAll(async () => {
 // The cumulative 07-01 suite deliberately exhausts its real IP limiter.
 // Isolate this suite's persisted limiter without bypassing policy or deleting data.
 const previousUrl = process.env.TEST_DATABASE_URL;
 const url = isolatedTestUrl(previousUrl);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 try { h = await repairHarness(); } finally { process.env.TEST_DATABASE_URL = previousUrl; }
 const created = await h.create();
 expect(created.status).toBe(201);
 order = created.body.data;
 const issued = await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {});
 expect(issued.status).toBe(201);
 token = issued.body.data.token;
 const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#008899' } }).jpeg().toBuffer();
 const uploaded = await h.call(h.actor, 'post', `/repairs/${order.id}/attachments?requestId=${randomUUID()}`).set('Content-Type', 'image/jpeg').send(image);
 expect(uploaded.status).toBe(201);
 photo = uploaded.body.data;
 document = (await h.call(h.actor, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE' })).body.data;
});
afterAll(async () => h?.close());
const portal = () => '/public/tracking/' + token + '/portal';
const publish = (actor, kind, id, visible) => h.call(actor, 'patch', `/repairs/${order.id}/portal-files/${kind}/${id}`, { visible });
it('decodes QR to only a random tracking URL without order identifiers or PII', async () => {
 const data = await trackingQr('https://portal.example.test', token);
 const { data: pixels, info } = await sharp(Buffer.from(data.split(',')[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
 expect(jsQR(new Uint8ClampedArray(pixels), info.width, info.height).data).toBe(trackingUrl('https://portal.example.test', token));
 expect(data).not.toContain(order.number);
 expect(() => trackingUrl('javascript:alert(1)', token)).toThrow();
});
it('denies private files and exposes only an explicit portal allowlist', async () => {
 const response = await h.call(null, 'get', portal());
 expect(response.status).toBe(200);
 expect(Object.keys(response.body.data).sort()).toEqual(['device', 'documents', 'estimate', 'orderNumber', 'photos', 'status']);
 expect(response.body.data.photos).toEqual([]);
 expect(response.body.data.documents).toEqual([]);
 expect((await h.call(null, 'get', portal() + '/photos/' + photo.id)).status).toBe(404);
 expect((await h.call(null, 'get', portal() + '/documents/' + document.id)).status).toBe(404);
 expect(response.headers['cache-control']).toBe('no-store');
});
it('requires live staff tenant policy to publish; downloads are capability and allowlist gated', async () => {
 expect((await publish(h.foreign, 'photos', photo.id, true)).status).toBe(404);
 expect((await publish(h.technician, 'photos', photo.id, true)).status).toBe(403);
 expect((await publish(null, 'photos', photo.id, true)).status).toBe(401);
 expect((await publish(h.actor, 'photos', photo.id, true)).status).toBe(200);
 expect((await publish(h.actor, 'documents', document.id, true)).status).toBe(200);
 const data = (await h.call(null, 'get', portal())).body.data;
 expect(data.photos).toEqual([{ id: photo.id }]);
 expect(data.documents).toEqual([{ id: document.id, type: 'INTAKE', locale: 'ru' }]);
 const pdf = await h.call(null, 'get', portal() + '/documents/' + document.id);
 expect(pdf.status).toBe(200);
 expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
 expect((await h.call(null, 'get', portal() + '/photos/' + photo.id)).headers['content-type']).toMatch(/image\/jpeg/);
 expect((await h.call(null, 'get', portal() + '/documents/' + randomUUID())).status).toBe(404);
 expect((await publish(h.actor, 'documents', document.id, false)).status).toBe(200);
 expect((await h.call(null, 'get', portal() + '/documents/' + document.id)).status).toBe(404);
});
it('projects a real latest estimate without approval side effects or internal financial data', async () => {
 await h.prisma.repairOrder.update({ where: { id: order.id }, data: { status: 'DIAGNOSIS' } });
 expect((await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Synthetic work', quantity: 2, unitPriceMinor: 12345 }], expiresAt: new Date(Date.now() + 86400000).toISOString() })).status).toBe(201);
 const data = (await h.call(null, 'get', portal())).body.data;
 expect(data.estimate.totalMinor).toBe('24690');
 expect(data.estimate.approved).toBe(false);
 expect(data.estimate.items).toEqual([{ description: 'Synthetic work', quantity: 2, totalMinor: '24690' }]);
 expect(await h.prisma.customerApproval.count({ where: { repairOrderId: order.id } })).toBe(0);
});
it('checks expiry, scope and revocation again on every portal and file request', async () => {
 const where = { tokenHash: createHash('sha256').update(token).digest('hex') };
 await h.prisma.publicTrackingToken.update({ where, data: { expiresAt: new Date(Date.now() - 1000) } });
 expect((await h.call(null, 'get', portal())).status).toBe(404);
 expect((await h.call(null, 'get', portal() + '/photos/' + photo.id)).status).toBe(404);
 await h.prisma.publicTrackingToken.update({ where, data: { expiresAt: new Date(Date.now() + 100000), scope: 'APPROVAL' } });
 expect((await h.call(null, 'get', portal())).status).toBe(404);
 await h.prisma.publicTrackingToken.update({ where, data: { scope: 'TRACKING_READ', revokedAt: new Date() } });
 expect((await h.call(null, 'get', portal())).status).toBe(404);
 expect((await h.call(null, 'get', portal() + '/photos/' + photo.id)).status).toBe(404);
});
