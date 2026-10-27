-- Database-owned defaults: Prisma must not substitute its client clock.
-- Existing schedules, retry times and data are preserved.
-- AlterTable
ALTER TABLE "NotificationEvent" ALTER COLUMN "availableAt" SET DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "NotificationDelivery" ALTER COLUMN "availableAt" SET DEFAULT CURRENT_TIMESTAMP;
