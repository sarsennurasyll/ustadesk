-- AlterTable
ALTER TABLE "OrganizationSettings" ADD COLUMN     "trackingExpiresInDays" INTEGER NOT NULL DEFAULT 30;


ALTER TABLE "OrganizationSettings" ADD CONSTRAINT "OrganizationSettings_trackingExpiresInDays_check" CHECK ("trackingExpiresInDays" BETWEEN 1 AND 30);
