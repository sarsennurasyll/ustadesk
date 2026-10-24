import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import request from 'supertest';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { portalHarness } from './portal-approval.js';

const spec = JSON.parse(fs.readFileSync(new URL('../../docs/openapi.json', import.meta.url)));
const methods = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);
const normalize = path => path.replace(/:[A-Za-z_][A-Za-z0-9_]*|\{[^}]+\}/g, '{}');
let h, order, token, photo;
beforeAll(async () => {
 h = await portalHarness();
 order = (await h.create()).body.data;
 const issued = await h.call(h.actor, 'post', `/repairs/${order.id}/tracking-links`, {});
 expect(issued.status).toBe(201); token = issued.body.data.token;
 const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).jpeg().toBuffer();
 const uploaded = await h.call(h.actor, 'post', `/repairs/${order.id}/attachments?requestId=${randomUUID()}`).set('Content-Type', 'image/jpeg').send(image);
 expect(uploaded.status).toBe(201); photo = uploaded.body.data;
});
afterAll(async () => h?.close());

function documentedPath(suffix, values) {
 const candidates = Object.keys(spec.paths).filter(path => path.endsWith(suffix));
 expect(candidates).toHaveLength(1);
 return candidates[0].replace(/\{([^}]+)\}/g, (_, key) => encodeURIComponent(values[key]));
}

it('matches every documented method/path against the actual mounted Express route inventory', () => {
 const actual = [];
 function walk(stack, prefix = '') {
  for (const layer of stack) {
   if (layer.route) {
    expect(typeof layer.route.path).toBe('string');
    for (const method of Object.keys(layer.route.methods)) {
     if (layer.route.methods[method]) actual.push(method + ' ' + normalize(prefix + layer.route.path));
    }
   } else if (layer.handle?.stack) {
    // Express 5 does not expose the mount string directly. Match the accepted
    // REST base and use its actual consumed prefix; an unexpected mount fails.
    expect(layer.match('/api/v1')).toBe(true);
    expect(layer.path).toBe('/api/v1');
    walk(layer.handle.stack, prefix + layer.path);
   }
  }
 }
 walk(h.app.router.stack);
 const documented = [];
 for (const [path, item] of Object.entries(spec.paths)) {
  for (const [method, operation] of Object.entries(item)) {
   if (!methods.has(method)) continue;
   const servers = operation.servers ?? item.servers ?? spec.servers ?? [{ url: '/' }];
   for (const server of servers) {
    const base = new URL(server.url, 'http://example.test').pathname.replace(/\/$/, '');
    documented.push(method + ' ' + normalize(base + path));
   }
  }
 }
 expect(actual.length).toBeGreaterThan(0);
 expect(new Set(actual).size).toBe(actual.length);
 expect(new Set(documented).size).toBe(documented.length);
 expect(new Set(documented)).toEqual(new Set(actual));
});

it('serves a real persisted repair using the tracking portal URL published in OpenAPI', async () => {
 const path = documentedPath('/public/tracking/{token}/portal', { token });
 const response = await request(h.app).get(path);
 expect(response.status).toBe(200);
 expect(response.body.data.orderNumber).toBe(order.number);
 expect(response.body.data.photos).toEqual([]);
 expect(response.headers['cache-control']).toBe('no-store');
 expect(response.body.data).not.toHaveProperty('customer');
});

it('enforces staff publication and capability file ACL using the documented URLs', async () => {
 const file = documentedPath('/public/tracking/{token}/portal/{kind}/{fileId}', { token, kind: 'photos', fileId: photo.id });
 const publish = documentedPath('/repairs/{id}/portal-files/{kind}/{fileId}', { id: order.id, kind: 'photos', fileId: photo.id });
 expect((await request(h.app).get(file)).status).toBe(404);
 expect((await request(h.app).patch(publish).send({ visible: true })).status).toBe(401);
 expect((await request(h.app).patch(publish).auth(h.foreign.accessToken, { type: 'bearer' }).send({ visible: true })).status).toBe(404);
 expect((await request(h.app).patch(publish).auth(h.actor.accessToken, { type: 'bearer' }).send({ visible: true })).status).toBe(200);
 const download = await request(h.app).get(file);
 expect(download.status).toBe(200);
 expect(download.headers['content-type']).toMatch(/^image\/jpeg/);
 expect((await sharp(download.body).metadata()).format).toBe('jpeg');
 await h.call(h.actor, 'delete', `/repairs/${order.id}/tracking-links/${token}`);
 expect((await request(h.app).get(file)).status).toBe(404);
});
