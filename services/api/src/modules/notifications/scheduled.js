import { enqueueDeadlineNotifications } from './scheduled-deadlines.js';
import { enqueueLowStockNotifications } from './scheduled-stock.js';

// One reminder per deadline value; low-stock reminders at most once per UTC day.
// Read and enqueue under the stock writers' tenant lock, with no external I/O.
export async function enqueueScheduledNotifications(prisma, now = new Date()) {
 const organizations = await prisma.organization.findMany({ select: { id: true } });
 for (const { id: organizationId } of organizations) await prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
  await enqueueDeadlineNotifications(tx, organizationId, now);
  await enqueueLowStockNotifications(tx, organizationId, now.toISOString().slice(0, 10));
 });
}
