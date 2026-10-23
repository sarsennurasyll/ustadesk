import { beforeAll, afterAll, it, expect } from 'vitest';
import { portalHarness } from '../integration/portal-approval.js';
import { runOnce } from '../../services/api/src/modules/notifications/worker.js';
import { claimDelivery, deliverChannel, runDeliveryOnce } from '../../services/api/src/modules/notifications/delivery-worker.js';
import { createDeliveryAdapters } from '../../services/api/src/modules/notifications/adapters.js';
import { notificationTemplate } from '../../services/api/src/modules/notifications/templates.js';
let h;
beforeAll(async () => { h = await portalHarness(); });
afterAll(async () => h?.close());
const base = () => `/organizations/${h.actor.organization.id}/settings`;
async function settings(extra = {}) {
 return h.call(h.actor, 'patch', base(), { locale: 'kk', timeZone: 'Asia/Almaty', notificationEmail: true, notificationPush: true, ...extra });
}
async function enqueue() {
 const response = await h.create({ assignedMemberId: h.member.id });
 expect(response.status).toBe(201);
 const event = await h.prisma.notificationEvent.findFirstOrThrow({ where: { repairOrderId: response.body.data.id } });
 // Avoid depending on sub-millisecond rounding of PostgreSQL timestamptz(3).
 await h.prisma.notificationEvent.update({ where: { id: event.id }, data: { availableAt: new Date(0) } });
 expect(await runOnce(h.prisma)).toBe(true);
 expect((await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: event.id } })).state).toBe('DELIVERED');
 await h.prisma.notificationDelivery.updateMany({ where: { eventId: event.id }, data: { availableAt: new Date(0) } });
 return event;
}
it('persists owner-only channel settings and rejects foreign tenant, technician and malformed input', async () => {
 expect((await h.call(h.actor, 'get', base())).body.data).toMatchObject({ notificationEmail: false, notificationPush: false });
 expect((await h.call(h.foreign, 'patch', base(), { locale: 'ru', timeZone: 'Asia/Almaty', notificationEmail: true })).status).toBe(404);
 expect((await h.call(h.technician, 'patch', base(), { locale: 'ru', timeZone: 'Asia/Almaty', notificationEmail: true })).status).toBe(403);
 expect((await settings({ notificationEmail: 'true' })).status).toBe(400);
 expect((await settings()).body.data).toMatchObject({ notificationEmail: true, notificationPush: true, locale: 'kk' });
});
it('delivers real SMTP to local Mailpit, persists separate Expo unconfigured state and deduplicates consumers', async () => {
 const event = await enqueue();
 const rows = await h.prisma.notificationDelivery.findMany({ where: { eventId: event.id } });
 expect(rows.map(x => x.channel).sort()).toEqual(['EMAIL', 'EXPO']);
 while (await runDeliveryOnce(h.prisma)) { /* no remote adapters */ }
 const delivered = await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { eventId_channel: { eventId: event.id, channel: 'EMAIL' } } });
 expect(delivered.state).toBe('DELIVERED');
 expect(delivered.attempts).toBe(1);
 expect((await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { eventId_channel: { eventId: event.id, channel: 'EXPO' } } })).history).toMatchObject([{ state: 'UNCONFIGURED', errorCode: 'EXPO_UNCONFIGURED' }]);
 expect(await deliverChannel(h.prisma, delivered)).toBe(false);
 const origin = new URL(process.env.MAILPIT_URL);
 if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Local Mailpit required');
 const search = await (await fetch(new URL('/api/v1/search?query=' + encodeURIComponent(`to:${h.foreign.user.email}`), origin))).json();
 expect(search.messages.length).toBeGreaterThan(0);
 const message = await (await fetch(new URL(`/api/v1/message/${search.messages[0].ID}`, origin))).json();
 expect(message.Text.trim()).toBe(notificationTemplate('ASSIGNMENT', 'kk').text);
 expect(JSON.stringify(message)).toContain(delivered.id + '@notifications.example.test');
 const own = await h.call(h.technician, 'get', `/notifications/${event.id}`);
 expect(own.body.data.channels).toHaveLength(2);
 expect(own.body.data.messages.en.text).toBe('Order assigned');
 expect(JSON.stringify(own.body)).not.toContain('leaseToken');
 expect((await h.call(h.actor, 'get', `/notifications/${event.id}`)).status).toBe(404);
 expect((await h.call(h.foreign, 'get', `/notifications/${event.id}`)).status).toBe(404);
});
it('returns only a WhatsApp deep link, validates input and preserves recipient ACL without delivery writes', async () => {
 const event = await h.prisma.notificationEvent.findFirstOrThrow();
 const input = { phone: ('+7' + '0'.repeat(9) + '1'), locale: 'en' };
 const count = await h.prisma.notificationDelivery.count();
 const response = await h.call(h.technician, 'post', `/notifications/${event.id}/whatsapp`, input);
 expect(response.status).toBe(200);
 expect(response.body.data.state).toBe('LINK_ONLY');
 expect(new URL(response.body.data.url).searchParams.get('text')).toBe('Order assigned');
 expect((await h.call(h.foreign, 'post', `/notifications/${event.id}/whatsapp`, input)).status).toBe(404);
 expect((await h.call(null, 'post', `/notifications/${event.id}/whatsapp`, input)).status).toBe(401);
 expect((await h.call(h.technician, 'post', `/notifications/${event.id}/whatsapp`, { ...input, phone: 'invalid' })).status).toBe(400);
 expect(await h.prisma.notificationDelivery.count()).toBe(count);
});
it('persists local SMTP errors, retry backoff/ceiling, expired lease fencing and disabled-channel skipping', async () => {
 const event = await enqueue();
 const email = await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { eventId_channel: { eventId: event.id, channel: 'EMAIL' } } });
 // Isolated external adapter boundary: deterministic SMTP failure; real PostgreSQL state machine.
 const unavailable = { email: async () => ({ state: 'RETRY', errorCode: 'MAIL_UNAVAILABLE' }), push: createDeliveryAdapters().push };
 await runDeliveryOnce(h.prisma, unavailable); // EMAIL or EXPO, process both before recovery
 await runDeliveryOnce(h.prisma, unavailable);
 const retry = await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: email.id } });
 expect(retry.state).toBe('RETRY');
 expect(retry.availableAt.getTime()).toBeGreaterThan(Date.now());
 for (let attempt = 2; attempt <= 5; attempt++) {
  await h.prisma.notificationDelivery.update({ where: { id: email.id }, data: { availableAt: new Date(0) } });
  const claim = await claimDelivery(h.prisma);
  expect(claim.id).toBe(email.id);
  expect(await deliverChannel(h.prisma, claim, unavailable)).toBe(true);
 }
 const dead = await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: email.id } });
 expect(dead.state).toBe('DEAD');
 expect(dead.history).toHaveLength(5);
 expect(dead.history.every(x => x.errorCode === 'MAIL_UNAVAILABLE')).toBe(true);
 const next = await enqueue();
 const old = await claimDelivery(h.prisma);
 await h.prisma.notificationDelivery.update({ where: { id: old.id }, data: { leaseUntil: new Date(0) } });
 await claimDelivery(h.prisma);
 expect(await deliverChannel(h.prisma, old, unavailable)).toBe(false);
 expect((await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: old.id } })).history).toMatchObject([{ state: 'ABANDONED' }]);
 expect((await settings({ notificationEmail: false, notificationPush: false })).status).toBe(200);
 await h.prisma.notificationDelivery.update({ where: { id: old.id }, data: { availableAt: new Date(0) } });
 while (await runDeliveryOnce(h.prisma, unavailable)) { /* disabled channels skip */ }
 expect((await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: old.id } })).state).toBe('SKIPPED');
 expect(await h.prisma.notification.count({ where: { eventId: next.id } })).toBe(1);
});
