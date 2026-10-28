-- AlterTable
ALTER TABLE "OrganizationSettings" ADD COLUMN     "policies" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "ManualApproval" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "estimateId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "method" VARCHAR(10) NOT NULL DEFAULT 'VERBAL',
    "comment" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManualApproval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ManualApproval_organizationId_repairOrderId_createdAt_id_idx" ON "ManualApproval"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ManualApproval_organizationId_requestId_key" ON "ManualApproval"("organizationId", "requestId");

-- AddForeignKey
ALTER TABLE "ManualApproval" ADD CONSTRAINT "ManualApproval_estimateId_repairOrderId_organizationId_ver_fkey" FOREIGN KEY ("estimateId", "repairOrderId", "organizationId", "version") REFERENCES "Estimate"("id", "repairOrderId", "organizationId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ManualApproval" ADD CONSTRAINT "ManualApproval_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ManualApproval" ADD CONSTRAINT "ManualApproval_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Keep persisted policy data an object; application validates every field.
ALTER TABLE "OrganizationSettings" ADD CONSTRAINT "OrganizationSettings_policies_object_check" CHECK (jsonb_typeof("policies") = 'object');
ALTER TABLE "ManualApproval" ADD CONSTRAINT "ManualApproval_verbal_receipt_check" CHECK ("version" > 0 AND "method" = 'VERBAL' AND length(btrim("comment")) > 0);
