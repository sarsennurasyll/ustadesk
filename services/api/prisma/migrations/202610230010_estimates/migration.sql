-- CreateTable
CREATE TABLE "Estimate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL,
    "risk" VARCHAR(4000) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "totalMinor" DECIMAL(16,0) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Estimate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EstimateItem" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "estimateId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" VARCHAR(10) NOT NULL,
    "description" VARCHAR(500) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" DECIMAL(16,0) NOT NULL,
    "totalMinor" DECIMAL(16,0) NOT NULL,

    CONSTRAINT "EstimateItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Estimate_organizationId_repairOrderId_version_idx" ON "Estimate"("organizationId", "repairOrderId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Estimate_id_organizationId_key" ON "Estimate"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Estimate_organizationId_requestId_key" ON "Estimate"("organizationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Estimate_repairOrderId_version_key" ON "Estimate"("repairOrderId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "EstimateItem_estimateId_position_key" ON "EstimateItem"("estimateId", "position");

-- AddForeignKey
ALTER TABLE "Estimate" ADD CONSTRAINT "Estimate_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Estimate" ADD CONSTRAINT "Estimate_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "EstimateItem" ADD CONSTRAINT "EstimateItem_estimateId_organizationId_fkey" FOREIGN KEY ("estimateId", "organizationId") REFERENCES "Estimate"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "Estimate" ADD CONSTRAINT "Estimate_values_check" CHECK ("version" > 0 AND "totalMinor" >= 0 AND "totalMinor" <= 9007199254740991);
ALTER TABLE "EstimateItem" ADD CONSTRAINT "EstimateItem_values_check" CHECK ("quantity" BETWEEN 1 AND 100000 AND "unitPriceMinor" BETWEEN 0 AND 1000000000 AND "totalMinor" = "quantity" * "unitPriceMinor" AND "type" IN ('LABOR', 'PART'));
