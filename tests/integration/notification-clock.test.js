import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { notificationWorkerFixture } from './notification-worker-fixture.js';
import { claimNext } from '../../services/api/src/modules/notifications/worker.js';
import { claimDelivery } from '../../services/api/src/modules/notifications/delivery-worker.js';

const eventData = h => ({ organizationId: h.recipient.organization.id, recipientId: h.recipient.member.id,
 dedupKey: randomUUID(), kind: 'STATUS' });

it.each(['event', 'channel'])('takes the %s default schedule from the transaction database clock, not a later client timestamp', async kind => {
 const h = await notificationWorkerFixture();
 try {
  const existing = kind === 'channel' ? await h.prisma.notificationEvent.create({ data: { ...eventData(h), state: 'DELIVERED' } }) : null;
  const result = await h.prisma.$transaction(async tx => {
   const [{ origin }] = await tx.$queryRaw`SELECT CURRENT_TIMESTAMP AS origin`;
   // Real DB delay separates a transaction default from a Prisma client-generated
   // timestamp. No mocked clock, rewritten report, polling allowance or sleep in
   // the production worker is used to manufacture an immediately due job.
   await tx.$queryRaw`SELECT pg_sleep(0.1)::text`;
   const row = kind === 'channel'
    ? await tx.notificationDelivery.create({ data: { eventId: existing.id, channel: 'EMAIL', locale: 'ru' } })
    : await tx.notificationEvent.create({ data: eventData(h) });
   return { origin, availableAt: row.availableAt, id: row.id };
  });
  expect(Math.abs(result.availableAt.getTime() - result.origin.getTime())).toBeLessThanOrEqual(1);
  const claimed = kind === 'channel' ? await claimDelivery(h.prisma) : await claimNext(h.prisma);
  expect(claimed.id).toBe(result.id);
  expect(claimed.attempts).toBe(1);
  expect(claimed.state).toBe('PROCESSING');
 } finally { await h.close(); }
}, 15000);

it('keeps explicit future event and channel retries ineligible and byte-for-byte unchanged', async () => {
 const h = await notificationWorkerFixture();
 try {
  const future = new Date(Date.now() + 60000);
  const event = await h.prisma.notificationEvent.create({ data: { ...eventData(h), state: 'RETRY', attempts: 1, availableAt: future } });
  const delivery = await h.prisma.notificationDelivery.create({ data: { eventId: event.id, channel: 'EMAIL', locale: 'ru', state: 'RETRY', attempts: 1, availableAt: future } });
  expect(await claimNext(h.prisma)).toBeNull();
  expect(await claimDelivery(h.prisma)).toBeNull();
  expect(await h.prisma.notificationEvent.findUniqueOrThrow({ where: { id: event.id } })).toEqual(event);
  expect(await h.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: delivery.id } })).toEqual(delivery);
 } finally { await h.close(); }
}, 15000);
