-- AlterTable
ALTER TABLE "ManualApproval" ADD COLUMN     "customerDecisionId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "CustomerApproval_id_repairOrderId_organizationId_version_key" ON "CustomerApproval"("id", "repairOrderId", "organizationId", "version");

-- AddForeignKey
ALTER TABLE "ManualApproval" ADD CONSTRAINT "ManualApproval_customerDecisionId_repairOrderId_organizati_fkey" FOREIGN KEY ("customerDecisionId", "repairOrderId", "organizationId", "version") REFERENCES "CustomerApproval"("id", "repairOrderId", "organizationId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;
