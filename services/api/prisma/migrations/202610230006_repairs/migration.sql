-- CreateTable
CREATE TABLE "RepairCounter" (
    "organizationId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "value" INTEGER NOT NULL,

    CONSTRAINT "RepairCounter_pkey" PRIMARY KEY ("organizationId","year")
);

-- CreateTable
CREATE TABLE "RepairOrder" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "assignedMemberId" UUID,
    "requestId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "number" VARCHAR(15) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'ACCEPTED',
    "reportedIssue" VARCHAR(4000) NOT NULL,
    "priority" VARCHAR(10) NOT NULL DEFAULT 'NORMAL',
    "accessories" VARCHAR(2000) NOT NULL DEFAULT '',
    "condition" VARCHAR(2000) NOT NULL DEFAULT '',
    "expectedAt" TIMESTAMPTZ(3),
    "preliminaryPriceMinor" DECIMAL(16,0),
    "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepairOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Device_id_customerId_organizationId_key" ON "Device"("id", "customerId", "organizationId");

-- CreateIndex
CREATE INDEX "RepairOrder_organizationId_acceptedAt_id_idx" ON "RepairOrder"("organizationId", "acceptedAt", "id");

-- CreateIndex
CREATE INDEX "RepairOrder_organizationId_customerId_idx" ON "RepairOrder"("organizationId", "customerId");

-- CreateIndex
CREATE INDEX "RepairOrder_organizationId_deviceId_idx" ON "RepairOrder"("organizationId", "deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "RepairOrder_organizationId_number_key" ON "RepairOrder"("organizationId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "RepairOrder_organizationId_requestId_key" ON "RepairOrder"("organizationId", "requestId");

-- AddForeignKey
ALTER TABLE "RepairCounter" ADD CONSTRAINT "RepairCounter_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "Customer"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_deviceId_customerId_organizationId_fkey" FOREIGN KEY ("deviceId", "customerId", "organizationId") REFERENCES "Device"("id", "customerId", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_assignedMemberId_organizationId_fkey" FOREIGN KEY ("assignedMemberId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "RepairCounter" ADD CONSTRAINT "RepairCounter_value_check" CHECK ("value" >= 1);
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_priority_check" CHECK ("priority" IN ('LOW','NORMAL','URGENT'));
ALTER TABLE "RepairOrder" ADD CONSTRAINT "RepairOrder_price_check" CHECK ("preliminaryPriceMinor" >= 0);
