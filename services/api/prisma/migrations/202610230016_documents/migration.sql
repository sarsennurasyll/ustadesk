-- AlterTable
ALTER TABLE "OrganizationSettings" ADD COLUMN     "requisites" VARCHAR(2000);

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "locale" VARCHAR(2) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "storageKey" VARCHAR(250) NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Document_storageKey_key" ON "Document"("storageKey");

-- CreateIndex
CREATE INDEX "Document_organizationId_repairOrderId_createdAt_id_idx" ON "Document"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Document_organizationId_requestId_key" ON "Document"("organizationId", "requestId");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

