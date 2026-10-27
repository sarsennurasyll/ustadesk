import { randomUUID } from 'node:crypto';
import http from 'node:http';
import request from 'supertest';
import sharp from 'sharp';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { portalHarness } from './portal-approval.js';
import { startServer } from '../../services/api/src/server.js';

let h, runtime, proxy, order, photo, document, tracking, publicEndpoint, bucket;
const sockets = new Set();
beforeAll(async () => {
 const upstream = new URL(process.env.S3_ENDPOINT);
 expect(['127.0.0.1', 'localhost', '[::1]']).toContain(upstream.hostname);
 // A separate local client-facing origin. Preserve signed Host headers so the
 // real MinIO verifier, not a stub, checks the public-origin signature.
 proxy = http.createServer((req, res) => {
  const outgoing = http.request({ hostname: upstream.hostname, port: upstream.port,
   method: req.method, path: req.url, headers: { ...req.headers, connection: 'close' } }, incoming => {
   res.writeHead(incoming.statusCode, incoming.headers); incoming.pipe(res);
  });
  outgoing.on('error', () => { res.statusCode = 502; res.end(); }); req.pipe(outgoing);
 });
 proxy.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
 await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
 publicEndpoint = 'http://127.0.0.1:' + proxy.address().port;
 h = await portalHarness();
 const [{ schema }] = await h.prisma.$queryRaw`SELECT current_schema() AS schema`;
 const database = new URL(process.env.TEST_DATABASE_URL); database.searchParams.set('schema', schema);
 bucket = 'synthetic-cx01-' + randomUUID();
 runtime = await startServer({ ...process.env, DATABASE_URL: database.href, NODE_ENV: 'test', PORT: '0', LOG_LEVEL: 'silent',
  S3_BUCKET: bucket, S3_PUBLIC_ENDPOINT: publicEndpoint });
 order = (await h.create()).body.data;
}, 120000);
afterAll(async () => {
 await runtime?.shutdown(); await h?.close();
 for (const socket of sockets) socket.destroy();
 if (proxy) await new Promise(resolve => proxy.close(resolve));
});
const call = (actor, method, path) => {
 const query = request(runtime.server)[method]('/api/v1' + path);
 return actor ? query.auth(actor.accessToken, { type: 'bearer' }) : query;
};
it('uses explicit server storage for real authenticated upload and signed client-origin download', async () => {
 const png = await sharp({ create: { width: 5, height: 5, channels: 3, background: 'green' } }).png().toBuffer();
 const upload = await call(h.actor, 'post', `/repairs/${order.id}/attachments?requestId=${randomUUID()}`).set('Content-Type', 'image/png').send(png);
 expect(upload.status).toBe(201); photo = upload.body.data;
 const response = await call(h.actor, 'get', `/repairs/${order.id}/attachments/${photo.id}/download`);
 expect(response.status).toBe(200);
 const url = new URL(response.body.data.url);
 expect(url.origin).toBe(publicEndpoint);
 expect(url.pathname.startsWith('/' + bucket + '/')).toBe(true);
 const image = await fetch(url);
 expect(image.status).toBe(200);
 expect((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).format).toBe('jpeg');
 expect((await fetch(url.origin + url.pathname)).status).toBe(403);
});
it('keeps tenant and authentication policy before issuing a client-facing URL', async () => {
 const path = `/repairs/${order.id}/attachments/${photo.id}/download`;
 expect((await call(h.foreign, 'get', path)).status).toBe(404);
 expect((await call(null, 'get', path)).status).toBe(401);
 expect((await call(h.actor, 'get', path)).status).toBe(200);
});
it('uses the same configured storage for PDF creation and authenticated download', async () => {
 const result = await call(h.actor, 'post', '/documents').send({ repairOrderId: order.id, type: 'INTAKE' });
 expect(result.status).toBe(201); document = result.body.data;
 const response = await call(h.actor, 'get', `/documents/${document.id}/download`);
 expect(response.status).toBe(200);
 expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
 expect((await call(h.foreign, 'get', `/documents/${document.id}/download`)).status).toBe(404);
});
it('serves explicitly published photo and PDF through the live capability proxy from the configured bucket', async () => {
 const issued = await call(h.actor, 'post', `/repairs/${order.id}/tracking-links`).send({});
 expect(issued.status).toBe(201); tracking = issued.body.data;
 for (const [kind, file] of [['photos', photo], ['documents', document]]) {
  const publication = `/repairs/${order.id}/portal-files/${kind}/${file.id}`;
  const path = `/public/tracking/${tracking.token}/portal/${kind}/${file.id}`;
  expect((await call(null, 'get', path)).status).toBe(404);
  expect((await call(h.actor, 'patch', publication).send({ visible: true })).status).toBe(200);
  const fileResponse = await call(null, 'get', path);
  expect(fileResponse.status).toBe(200);
  expect(fileResponse.headers['cache-control']).toBe('no-store');
  expect((await call(h.actor, 'patch', publication).send({ visible: false })).status).toBe(200);
  expect((await call(null, 'get', path)).status).toBe(404);
 }
});
