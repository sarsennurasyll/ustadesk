import { randomUUID } from 'node:crypto';
import { scheduledStockFixture } from './scheduled-stock-fixture.js';

export async function deadlineOrders(prisma, recipient, count, extra = {}) {
 const organizationId = recipient.organization.id;
 const customer = await prisma.customer.create({ data: { organizationId, name: 'Synthetic deadline customer', phone: '+442012345678' } });
 const device = await prisma.device.create({ data: { organizationId, customerId: customer.id, type: 'Phone', manufacturer: 'Synthetic', model: 'Deadline fixture' } });
 const records = Array.from({ length: count }, (_, index) => ({ id: randomUUID(), organizationId, customerId: customer.id, deviceId: device.id,
  requestId: randomUUID(), fingerprint: 'synthetic-deadline-fixture', number: 'T-' + randomUUID().slice(0, 12),
  reportedIssue: 'Synthetic deadline fixture', expectedAt: new Date('2030-01-01T12:00:00.123Z'), ...extra,
  // Index intentionally affects only synthetic creation order, never pagination.
  acceptedAt: new Date(Date.UTC(2029, 0, 1) + index) }));
 if (records.length) await prisma.repairOrder.createMany({ data: records });
 return records;
}

export async function scheduledDeadlineFixture(count = 0) {
 const h = await scheduledStockFixture();
 const orders = await deadlineOrders(h.prisma, h.recipient, count);
 return { ...h, orders };
}
