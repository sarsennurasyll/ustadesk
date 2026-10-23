import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { repairHarness } from '../integration/repair-workplace.js';
import { createStorage } from '../../services/api/src/modules/attachments/storage.js';
import { types, titles } from '../../services/api/src/modules/documents/pdf.js';
let h, order, document, original;
beforeAll(async () => {
 h = await repairHarness();
 order = (await h.create({ preliminaryPriceMinor: 12345 })).body.data;
 await h.prisma.organization.update({ where: { id: h.actor.organization.id }, data: { name: 'Synthetic Ә Ғ Қ Ң Ө Ұ Ү Һ І ә ғ қ ң ө ұ ү һ і' } });
 const settings = await h.call(h.actor, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', requisites: 'Сервис Қазақстан — синтетические реквизиты' });
 expect(settings.status).toBe(200);
 expect(settings.body.data.requisites).toBe('Сервис Қазақстан — синтетические реквизиты');
 await h.prisma.repairOrder.update({ where: { id: order.id }, data: { status: 'DIAGNOSIS' } });
 expect((await h.call(h.actor, 'post', '/diagnostics', { repairOrderId: order.id, findings: 'Құрылғы тексерілді — диагностика', outcome: 'REPAIRABLE' })).status).toBe(201);
 expect((await h.call(h.actor, 'post', '/estimates', { repairOrderId: order.id, items: [{ type: 'LABOR', description: 'Жөндеу работы', quantity: 3, unitPriceMinor: 12345 }], expiresAt: new Date(Date.now() + 86400000).toISOString() })).status).toBe(201);
 expect((await h.call(h.actor, 'post', '/payments', { repairOrderId: order.id, amountMinor: 1000, method: 'CASH' }).set('Idempotency-Key', randomUUID())).status).toBe(201);
 expect((await h.call(h.actor, 'post', '/discounts', { repairOrderId: order.id, amountMinor: 100, reason: 'Synthetic discount' }).set('Idempotency-Key', randomUUID())).status).toBe(201);
 await h.prisma.repairWork.createMany({ data: ['PUBLIC', 'PRIVATE'].map(visibility => ({ organizationId: h.actor.organization.id, repairOrderId: order.id, actorId: h.actor.membership.id, kind: 'WORK', visibility, description: visibility === 'PRIVATE' ? 'PRIVATE-SENTINEL' : 'Ремонт аяқталды' })) });
});
afterAll(async () => h?.close());
const create = input => h.call(h.actor, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE', ...input });
const download = (actor, id, app) => h.call(actor, 'get', `/documents/${id}/download`, undefined, app);
async function content(bytes) {
 const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false });
 const pdf = await loading.promise;
 try {
  let text = '';
  for (let page = 1; page <= pdf.numPages; page++) text += (await (await pdf.getPage(page)).getTextContent()).items.map(item => item.str).join('');
  return { text, pages: pdf.numPages };
 } finally { await loading.destroy(); }
}
it('renders six real PDFs with parsed RU/KK text, embedded fonts, exact totals and source-specific content', async () => {
 for (let index = 0; index < types.length; index++) {
  const locale = index % 2 ? 'kk' : 'ru';
  const issued = await create({ type: types[index], locale });
  expect(issued.status).toBe(201);
  const response = await download(h.actor, issued.body.data.id);
  expect(response.status).toBe(200);
  expect(response.headers['content-type']).toContain('application/pdf');
  expect(response.headers['cache-control']).toContain('no-store');
  expect(response.body.subarray(0, 5).toString()).toBe('%PDF-');
  expect(response.body.toString('latin1')).toMatch(/\/FontFile[23]/);
  const parsed = await content(response.body);
  expect(parsed.pages).toBeGreaterThan(0);
  expect(parsed.text).toContain(titles[locale][index]);
  expect(parsed.text).toContain('Ә Ғ Қ Ң Ө Ұ Ү Һ І ә ғ қ ң ө ұ ү һ і');
  expect(parsed.text).toContain('369.35 KZT');
  expect(parsed.text).toContain('359.35 KZT');
  expect(parsed.text).toContain('10.00 KZT');
  expect(parsed.text).toContain('Сервис Қазақстан');
  expect(parsed.text).not.toContain('PRIVATE-SENTINEL');
  if (types[index] === 'DIAGNOSTIC') expect(parsed.text).toContain('Құрылғы тексерілді');
  if (types[index] === 'ESTIMATE') expect(parsed.text).toContain('123.45 KZT');
  if (!index) { document = issued.body.data; original = response.body; }
 }
}, 30000);
it('denies foreign IDs, absent sessions, technicians and forged tenant fields on create/download', async () => {
 expect((await h.call(h.foreign, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE' })).status).toBe(404);
 expect((await download(h.foreign, document.id)).status).toBe(404);
 expect((await download(null, document.id)).status).toBe(401);
 expect((await download(h.technician, document.id)).status).toBe(403);
 expect((await h.call(h.technician, 'post', '/documents', { repairOrderId: order.id, type: 'INTAKE' })).status).toBe(403);
 expect((await create({ organizationId: h.foreign.organization.id })).status).toBe(400);
 expect((await create({ type: 'OTHER' })).status).toBe(400);
 expect((await download(h.actor, '../secret')).status).toBe(404);
 expect((await download(h.actor, randomUUID())).status).toBe(404);
 expect((await h.call(h.foreign, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', requisites: 'Forged details' })).status).toBe(404);
 expect((await h.call(h.technician, 'patch', `/organizations/${h.actor.organization.id}/settings`, { locale: 'ru', timeZone: 'Asia/Almaty', requisites: 'Forged details' })).status).toBe(403);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'ADMINISTRATOR' } });
 expect((await download(h.technician, document.id)).status).toBe(200);
 await h.prisma.organizationMember.update({ where: { id: h.member.id }, data: { role: 'TECHNICIAN' } });
});
it('keeps the saved snapshot and bytes across source changes/restarts; concurrent retries create one audit', async () => {
 const requestId = randomUUID();
 const responses = await Promise.all([create({ requestId }), create({ requestId })]);
 expect(responses.map(row => row.status)).toEqual([201, 201]);
 expect(responses[0].body.data.id).toBe(responses[1].body.data.id);
 const saved = await h.prisma.document.findUnique({ where: { id: document.id } });
 await h.prisma.organization.update({ where: { id: h.actor.organization.id }, data: { name: 'Changed Organization' } });
 await h.prisma.repairOrder.update({ where: { id: order.id }, data: { reportedIssue: 'Changed issue' } });
 expect((await download(h.actor, document.id, h.restart(h.prisma))).body.equals(original)).toBe(true);
 expect((await h.prisma.document.findUnique({ where: { id: document.id } })).snapshot).toEqual(saved.snapshot);
 expect((await create({ requestId })).body.data.id).toBe(responses[0].body.data.id);
 expect((await create({ requestId, locale: 'kk' })).status).toBe(409);
 expect(await h.prisma.document.count({ where: { organizationId: h.actor.organization.id, requestId } })).toBe(1);
 expect(await h.prisma.auditLog.count({ where: { repairOrderId: order.id, action: 'DOCUMENT_CREATED', details: { path: ['documentId'], equals: responses[0].body.data.id } } })).toBe(1);
});
it('rejects missing sources, tampered storage and revoked sessions without serving bytes', async () => {
 const fresh = (await h.create()).body.data;
 expect((await create({ repairOrderId: fresh.id, type: 'ESTIMATE' })).status).toBe(409);
 expect((await create({ repairOrderId: fresh.id, type: 'DIAGNOSTIC' })).status).toBe(409);
 const issued = (await create({ type: 'WARRANTY' })).body.data;
 const row = await h.prisma.document.findUnique({ where: { id: issued.id } });
 await createStorage().putPdf(row.storageKey, Buffer.from('%PDF-invalid'));
 expect((await download(h.actor, issued.id)).status).toBe(503);
 expect((await h.call(h.actor, 'patch', '/documents/' + document.id, { snapshot: {} })).status).toBe(404);
 expect((await h.call(h.actor, 'post', '/auth/logout')).status).toBe(200);
 expect((await download(h.actor, document.id)).status).toBe(401);
});
