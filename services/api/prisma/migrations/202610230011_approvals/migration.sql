-- CreateTable
CREATE TABLE "CustomerApproval" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "estimateId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),
    "decision" VARCHAR(20),
    "comment" VARCHAR(2000),
    "decidedAt" TIMESTAMPTZ(3),
    "decisionRequestId" UUID,

    CONSTRAINT "CustomerApproval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerApproval_organizationId_repairOrderId_createdAt_id_idx" ON "CustomerApproval"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerApproval_organizationId_requestId_key" ON "CustomerApproval"("organizationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Estimate_id_repairOrderId_organizationId_version_key" ON "Estimate"("id", "repairOrderId", "organizationId", "version");

-- AddForeignKey
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_estimateId_repairOrderId_organizationId_v_fkey" FOREIGN KEY ("estimateId", "repairOrderId", "organizationId", "version") REFERENCES "Estimate"("id", "repairOrderId", "organizationId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

