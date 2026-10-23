-- AlterTable
ALTER TABLE "OrganizationSettings" ADD COLUMN     "notificationEmail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notificationPush" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "channel" VARCHAR(10) NOT NULL,
    "locale" VARCHAR(2) NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseToken" UUID,
    "history" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NotificationDelivery_state_availableAt_leaseUntil_idx" ON "NotificationDelivery"("state", "availableAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationDelivery_eventId_channel_key" ON "NotificationDelivery"("eventId", "channel");

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "NotificationEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

