-- CreateEnum
CREATE TYPE "DiagnosticOutcome" AS ENUM ('REPAIRABLE', 'NOT_WORTH_REPAIRING', 'NEEDS_MORE_TESTS', 'CUSTOMER_DECLINED');

-- CreateTable
CREATE TABLE "Diagnostic" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "findings" VARCHAR(4000) NOT NULL,
    "outcome" "DiagnosticOutcome" NOT NULL,
    "requestId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Diagnostic_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Diagnostic_organizationId_repairOrderId_createdAt_id_idx" ON "Diagnostic"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Diagnostic_organizationId_requestId_key" ON "Diagnostic"("organizationId", "requestId");

-- AddForeignKey
ALTER TABLE "Diagnostic" ADD CONSTRAINT "Diagnostic_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Diagnostic" ADD CONSTRAINT "Diagnostic_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

