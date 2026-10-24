import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { isolatedTestUrl } from './test-schema-url.js';
import { prepareTestSchema } from './prepare-test-schema.js';
import { testDatabaseUrl } from './database.js';

// Workers claim across the schema. Never let them consume another suite's jobs.
export async function notificationWorkerFixture() {
 const url = isolatedTestUrl(testDatabaseUrl());
 await prepareTestSchema(url);
 const prisma = new PrismaClient({ datasources: { db: { url } } });
 const createRecipient = async (settings = {}) => {
  const organization = await prisma.organization.create({ data: { name: 'Synthetic notification queue', settings: { create: settings } } });
  const user = await prisma.user.create({ data: { name: 'Synthetic notification recipient', email: `worker-${randomUUID()}@example.test`, passwordHash: 'placeholder-unused-password-hash' } });
  const member = await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'OWNER' } });
  return { organization, user, member };
 };
 const recipient = await createRecipient();
 return { prisma, url, recipient, createRecipient, close: () => prisma.$disconnect() };
}

export async function pendingEvents(prisma, recipient, count, extra = {}) {
 const records = Array.from({ length: count }, () => ({ id: randomUUID(), organizationId: recipient.organization.id,
  recipientId: recipient.member.id, kind: 'STATUS', dedupKey: randomUUID(), availableAt: new Date(0), ...extra }));
 await prisma.notificationEvent.createMany({ data: records });
 return records.map(row => row.id);
}
