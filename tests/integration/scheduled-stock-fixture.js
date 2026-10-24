import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { notificationWorkerFixture } from './notification-worker-fixture.js';

export async function scheduledStockFixture(count = 0) {
 const h = await notificationWorkerFixture();
 const items = Array.from({ length: count }, () => ({ id: randomUUID(), organizationId: h.recipient.organization.id,
  name: 'Synthetic scheduled stock', sku: randomUUID(), purchasePriceMinor: '100', salePriceMinor: '200', minimumQuantity: 1 }));
 if (items.length) await h.prisma.inventoryItem.createMany({ data: items });
 const addMember = async (role, active = true) => {
  const user = await h.prisma.user.create({ data: { name: 'Synthetic scheduled recipient', email: `scheduled-${randomUUID()}@example.test`, passwordHash: 'placeholder-unused-password-hash' } });
  return h.prisma.organizationMember.create({ data: { userId: user.id, organizationId: h.recipient.organization.id, role, active } });
 };
 const session = await h.prisma.session.create({ data: { membershipId: h.recipient.member.id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 600000) } });
 const token = jwt.sign({ sid: session.id, type: 'access' }, process.env.JWT_ACCESS_SECRET, { subject: h.recipient.user.id, issuer: 'ustadesk', audience: 'ustadesk-api', expiresIn: '10m' });
 return { ...h, items, addMember, header: 'Bearer ' + token };
}
