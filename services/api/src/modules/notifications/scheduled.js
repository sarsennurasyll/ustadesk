import { enqueueDeadlineNotifications } from './scheduled-deadlines.js';
import { enqueueLowStockNotifications } from './scheduled-stock.js';

const TENANT_PAGE_SIZE = 100;

// One reminder per deadline value; low-stock reminders at most once per UTC day.
// Read and enqueue under the stock writers' tenant lock, with no external I/O.
export async function enqueueScheduledNotifications(prisma, now = new Date(), { shouldStop = () => false, betweenTenants } = {}) {
 const utcDay = now.toISOString().slice(0, 10);
 let after, failure;
 while (!shouldStop()) {
  const organizations = await prisma.organization.findMany({
   where: after ? { id: { gt: after } } : {},
   orderBy: { id: 'asc' }, take: TENANT_PAGE_SIZE, select: { id: true },
  });
  for (const { id: organizationId } of organizations) {
   // Finish an in-flight transaction, but acquire no next tenant after stop.
   if (shouldStop()) break;
   try {
    await prisma.$transaction(async tx => {
     await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE`;
     await enqueueDeadlineNotifications(tx, organizationId, now);
     await enqueueLowStockNotifications(tx, organizationId, utcDay);
    });
   } catch (error) {
    // Keep the first failure, not an unbounded list or a false success. Each
    // tenant rolls back independently; healthy later tenants must still run.
    failure ??= error;
   }
   // Delivery may run here only after the tenant transaction has settled.
   if (!shouldStop()) await betweenTenants?.();
  }
  if (organizations.length < TENANT_PAGE_SIZE) break;
  after = organizations.at(-1).id;
 }
 if (failure) throw failure;
}
