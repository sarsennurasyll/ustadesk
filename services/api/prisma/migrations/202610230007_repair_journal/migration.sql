-- CreateTable
-- Existing orders retain their original history; no invented actors/backfill.
CREATE TABLE "RepairStatusHistory" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "fromStatus" VARCHAR(30),
    "toStatus" VARCHAR(30) NOT NULL,
    "comment" VARCHAR(4000) NOT NULL,
    "reason" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepairStatusHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepairWork" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "visibility" VARCHAR(10) NOT NULL DEFAULT 'PRIVATE',
    "kind" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepairWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "details" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepairStatusHistory_organizationId_repairOrderId_createdAt__idx" ON "RepairStatusHistory"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "RepairWork_organizationId_repairOrderId_createdAt_id_idx" ON "RepairWork"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "AuditLog_organizationId_repairOrderId_createdAt_id_idx" ON "AuditLog"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RepairOrder_id_organizationId_key" ON "RepairOrder"("id", "organizationId");

-- AddForeignKey
ALTER TABLE "RepairStatusHistory" ADD CONSTRAINT "RepairStatusHistory_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairStatusHistory" ADD CONSTRAINT "RepairStatusHistory_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairWork" ADD CONSTRAINT "RepairWork_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairWork" ADD CONSTRAINT "RepairWork_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_status_check" CHECK ("status" IN ('ACCEPTED','DIAGNOSIS','AWAITING_APPROVAL','AWAITING_PARTS','IN_REPAIR','QUALITY_CHECK','READY','DELIVERED','CANCELLED','DECLINED'));
ALTER TABLE "RepairWork" ADD CONSTRAINT "RepairWork_visibility_check" CHECK ("visibility" IN ('PRIVATE','PUBLIC'));
ALTER TABLE "RepairWork" ADD CONSTRAINT "RepairWork_kind_check" CHECK ("kind" IN ('WORK','NOTE'));

