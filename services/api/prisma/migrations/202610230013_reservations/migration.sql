-- AlterTable
ALTER TABLE "InventoryItem" ADD COLUMN     "reservedQuantity" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "StockReservation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "inventoryItemId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'RESERVED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReservationOperation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "reservationId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "valueDeltaMinor" DECIMAL(16,0) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReservationOperation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockReservation_organizationId_repairOrderId_createdAt_id_idx" ON "StockReservation"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "StockReservation_id_organizationId_key" ON "StockReservation"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ReservationOperation_organizationId_requestKey_key" ON "ReservationOperation"("organizationId", "requestKey");

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_inventoryItemId_organizationId_fkey" FOREIGN KEY ("inventoryItemId", "organizationId") REFERENCES "InventoryItem"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ReservationOperation" ADD CONSTRAINT "ReservationOperation_reservationId_organizationId_fkey" FOREIGN KEY ("reservationId", "organizationId") REFERENCES "StockReservation"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ReservationOperation" ADD CONSTRAINT "ReservationOperation_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;


ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_reserved_bounds" CHECK ("reservedQuantity" >= 0 AND "reservedQuantity" <= "quantity");
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_bounds" CHECK ("quantity" BETWEEN 1 AND 1000000 AND "status" IN ('RESERVED', 'CONSUMED', 'RELEASED'));
ALTER TABLE "ReservationOperation" ADD CONSTRAINT "ReservationOperation_bounds" CHECK (length(trim("reason")) > 0 AND "action" IN ('RESERVE', 'CONSUME', 'RELEASE') AND "valueDeltaMinor" <= 0 AND ("action" = 'CONSUME' OR "valueDeltaMinor" = 0));
