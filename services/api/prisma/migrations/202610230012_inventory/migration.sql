-- CreateTable
CREATE TABLE "Supplier" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,

    CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryItem" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "supplierId" UUID,
    "name" VARCHAR(200) NOT NULL,
    "sku" VARCHAR(100) NOT NULL,
    "category" VARCHAR(200) NOT NULL DEFAULT '',
    "manufacturer" VARCHAR(200) NOT NULL DEFAULT '',
    "location" VARCHAR(200) NOT NULL DEFAULT '',
    "purchasePriceMinor" DECIMAL(16,0) NOT NULL,
    "salePriceMinor" DECIMAL(16,0) NOT NULL,
    "stockValueMinor" DECIMAL(16,0) NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "minimumQuantity" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "inventoryItemId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "unitCostMinor" DECIMAL(16,0) NOT NULL,
    "valueDeltaMinor" DECIMAL(16,0) NOT NULL,
    "balanceQuantity" INTEGER NOT NULL,
    "balanceValueMinor" DECIMAL(16,0) NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Supplier_organizationId_name_id_idx" ON "Supplier"("organizationId", "name", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Supplier_id_organizationId_key" ON "Supplier"("id", "organizationId");

-- CreateIndex
CREATE INDEX "InventoryItem_organizationId_name_id_idx" ON "InventoryItem"("organizationId", "name", "id");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_id_organizationId_key" ON "InventoryItem"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_organizationId_sku_key" ON "InventoryItem"("organizationId", "sku");

-- CreateIndex
CREATE INDEX "StockMovement_organizationId_inventoryItemId_createdAt_id_idx" ON "StockMovement"("organizationId", "inventoryItemId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "StockMovement_organizationId_requestKey_key" ON "StockMovement"("organizationId", "requestKey");

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_supplierId_organizationId_fkey" FOREIGN KEY ("supplierId", "organizationId") REFERENCES "Supplier"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_inventoryItemId_organizationId_fkey" FOREIGN KEY ("inventoryItemId", "organizationId") REFERENCES "InventoryItem"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Domain bounds also protect direct SQL writes.
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_bounds" CHECK (
 "quantity" BETWEEN 0 AND 1000000 AND "minimumQuantity" BETWEEN 0 AND 1000000
 AND "purchasePriceMinor" BETWEEN 0 AND 1000000000 AND "salePriceMinor" BETWEEN 0 AND 1000000000
 AND "stockValueMinor" >= 0 AND ("quantity" <> 0 OR "stockValueMinor" = 0));
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_bounds" CHECK (
 "type" IN ('RECEIPT', 'ADJUSTMENT') AND "quantity" <> 0 AND abs("quantity") <= 1000000
 AND ("type" <> 'RECEIPT' OR "quantity" > 0) AND length(trim("reason")) > 0
 AND "unitCostMinor" BETWEEN 0 AND 1000000000 AND "balanceQuantity" >= 0 AND "balanceValueMinor" >= 0
 AND (("quantity" > 0 AND "valueDeltaMinor" >= 0) OR ("quantity" < 0 AND "valueDeltaMinor" <= 0)));
