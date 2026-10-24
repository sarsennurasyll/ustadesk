import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { crmHarness } from '../integration/crm.js';
import { isolatedTestUrl } from '../integration/test-schema-url.js';
import { prepareTestSchema } from '../integration/prepare-test-schema.js';
import { runAttachmentDeletionOnce } from '../../services/api/src/modules/attachments/deletion-worker.js';
let h, order, image;
beforeAll(async () => {
 // The real server worker must not consume this suite's pending deletion job.
 const previous = process.env.TEST_DATABASE_URL, url = isolatedTestUrl(previous);
 await prepareTestSchema(url);
 process.env.TEST_DATABASE_URL = url;
 try { h = await crmHarness(); } finally { process.env.TEST_DATABASE_URL = previous; }
 const customer = (await h.call(h.actor, 'post', '/customers', { name: 'Synthetic Attachments', phone: '+442012345678' })).body.data;
 const device = (await h.call(h.actor, 'post', '/devices', { customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Test' })).body.data;
 order = (await h.call(h.actor, 'post', '/repairs', { customerId: customer.id, deviceId: device.id, reportedIssue: 'Synthetic photo test' })).body.data;
 image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
});
afterAll(async () => h?.close());
const root = () => `/repairs/${order.id}/attachments`;
const upload = (actor = h.actor, bytes = image, mime = 'image/png', key = randomUUID(), suffix = '') => {
 const req = request(h.app).post('/api/v1' + root() + '?requestId=' + key + suffix).set('Content-Type', mime);
 if (actor) req.auth(actor.accessToken, { type: 'bearer' });
 return req.send(bytes);
};
it('stores private compressed bytes in local S3 and metadata in PostgreSQL; signs only after ACL', async () => {
 const response = await upload();
 expect(response.status).toBe(201);
 const item = response.body.data;
 expect(item).toMatchObject({ mime: 'image/jpeg', size: expect.any(Number) });
 expect(Object.keys(item).sort()).toEqual(['createdAt', 'id', 'mime', 'size']);
 const row = await h.prisma.attachment.findUnique({ where: { id: item.id } });
 expect(row.organizationId).toBe(h.actor.organization.id);
 expect(row.objectKey).not.toContain(order.id);
 const signed = await h.call(h.actor, 'get', root() + '/' + item.id + '/download');
 expect(signed.status).toBe(200);
 expect(signed.headers['cache-control']).toBe('private, no-store');
 expect(new URL(signed.body.data.url).searchParams.get('X-Amz-Expires')).toBe('60');
 const downloaded = await fetch(signed.body.data.url);
 expect(downloaded.status).toBe(200);
 expect((await sharp(Buffer.from(await downloaded.arrayBuffer())).metadata()).format).toBe('jpeg');
 const anonymous = new URL(signed.body.data.url); anonymous.search = '';
 expect((await fetch(anonymous)).status).toBe(403);
 const restarted = await h.call(h.actor, 'get', root(), undefined, h.restart(h.prisma));
 expect(restarted.body.data.items.some(entry => entry.id === item.id)).toBe(true);
});
it('rejects MIME spoofing, corrupt images, oversized bytes and forged writable fields without DB writes', async () => {
 const before = await h.prisma.attachment.count({ where: { repairOrderId: order.id } });
 expect((await upload(h.actor, image, 'image/jpeg')).status).toBe(415);
 expect((await upload(h.actor, Buffer.from('invalid'), 'image/png')).status).toBe(415);
 expect((await upload(h.actor, Buffer.from('<svg/>'), 'image/svg+xml')).status).toBe(415);
 expect((await upload(h.actor, Buffer.from('{}'), 'application/json')).status).toBe(415);
 expect((await upload(h.actor, Buffer.alloc(8 * 1024 * 1024 + 1))).status).toBe(413);
 expect((await upload(h.actor, image, 'image/png', randomUUID(), '&organizationId=' + h.foreign.organization.id)).status).toBe(400);
 expect(await h.prisma.attachment.count({ where: { repairOrderId: order.id } })).toBe(before);
});
it('serializes retries, rejects changed payload and revokes bytes and subsequent signing', async () => {
 const key = randomUUID();
 const responses = await Promise.all([upload(h.actor, image, 'image/png', key), upload(h.actor, image, 'image/png', key)]);
 expect(responses.map(r => r.status)).toEqual([201, 201]);
 expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
 expect(await h.prisma.attachment.count({ where: { repairOrderId: order.id, requestId: key } })).toBe(1);
 const changed = await sharp(image).negate().png().toBuffer();
 expect((await upload(h.actor, changed, 'image/png', key)).status).toBe(409);
 const id = responses[0].body.data.id;
 const signed = (await h.call(h.actor, 'get', root() + '/' + id + '/download')).body.data.url;
 expect((await h.call(h.actor, 'delete', root() + '/' + id)).status).toBe(200);
 expect((await h.call(h.actor, 'get', root() + '/' + id + '/download')).status).toBe(404);
 expect(await runAttachmentDeletionOnce(h.prisma)).toBe(true);
 expect((await fetch(signed)).status).toBe(404);
 expect((await h.call(h.actor, 'get', root() + '/' + id + '/download')).status).toBe(404);
 expect((await upload(h.actor, image, 'image/png', key)).status).toBe(409);
 expect((await h.call(h.actor, 'get', root())).body.data.items.some(i => i.id === id)).toBe(false);
});
it('enforces foreign tenant, nested attachment, assigned technician, administrator and revoked membership ACL', async () => {
 const item = (await upload()).body.data;
 for (const suffix of ['', '/' + item.id + '/download']) {
  expect((await h.call(h.foreign, 'get', root() + suffix)).status).toBe(404);
  expect((await h.call(null, 'get', root() + suffix)).status).toBe(401);
 }
 expect((await upload(h.foreign)).status).toBe(404);
 expect((await h.call(h.foreign, 'delete', root() + '/' + item.id)).status).toBe(404);
 const other = (await h.call(h.actor, 'post', '/repairs', { customerId: order.customerId, deviceId: order.deviceId, reportedIssue: 'Synthetic other attachment scope' })).body.data;
 for (const method of ['get', 'delete']) {
  expect((await h.call(h.actor, method, `/repairs/${other.id}/attachments/${item.id}` + (method === 'get' ? '/download' : ''))).status).toBe(404);
 }
 await expect(h.prisma.attachment.create({ data: { organizationId: h.actor.organization.id, repairOrderId: order.id, actorId: h.foreign.membership.id, requestId: randomUUID(), fingerprint: '0'.repeat(64), objectKey: randomUUID(), size: 1 } })).rejects.toMatchObject({ code: 'P2003' });
 const member = await h.prisma.organizationMember.create({ data: { organizationId: h.actor.organization.id, userId: h.foreign.user.id, role: 'TECHNICIAN' } });
 const technician = (await h.call(h.foreign, 'post', '/auth/switch-organization', { organizationId: h.actor.organization.id })).body.data;
 expect((await h.call(technician, 'get', root())).status).toBe(404);
 await h.prisma.repairOrder.update({ where: { id: order.id }, data: { assignedMemberId: member.id } });
 expect((await h.call(technician, 'get', root())).status).toBe(200);
 expect((await upload(technician)).status).toBe(201);
 expect((await h.call(technician, 'get', root() + '/' + item.id + '/download')).status).toBe(200);
 expect((await h.call(h.actor, 'get', root() + '/' + randomUUID() + '/download')).status).toBe(404);
 await h.prisma.organizationMember.update({ where: { id: member.id }, data: { active: false } });
 expect((await h.call(technician, 'get', root() + '/' + item.id + '/download')).status).toBe(401);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'ADMINISTRATOR' } });
 expect((await h.call(h.actor, 'get', root())).status).toBe(200);
 expect((await upload()).status).toBe(201);
 await h.prisma.organizationMember.update({ where: { id: h.actor.membership.id }, data: { role: 'OWNER' } });
 expect((await h.prisma.attachment.findUnique({ where: { id: item.id } })).revokedAt).toBeNull();
});
