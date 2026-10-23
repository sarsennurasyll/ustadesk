-- CreateTable
CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "amountMinor" DECIMAL(16,0) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" VARCHAR(20) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Refund" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "amountMinor" DECIMAL(16,0) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paymentId" UUID NOT NULL,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepairDiscount" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "requestKey" VARCHAR(128) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "amountMinor" DECIMAL(16,0) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepairDiscount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payment_organizationId_repairOrderId_createdAt_id_idx" ON "Payment"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_id_repairOrderId_organizationId_key" ON "Payment"("id", "repairOrderId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_organizationId_requestKey_key" ON "Payment"("organizationId", "requestKey");

-- CreateIndex
CREATE INDEX "Refund_organizationId_repairOrderId_createdAt_id_idx" ON "Refund"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Refund_organizationId_requestKey_key" ON "Refund"("organizationId", "requestKey");

-- CreateIndex
CREATE INDEX "RepairDiscount_organizationId_repairOrderId_createdAt_id_idx" ON "RepairDiscount"("organizationId", "repairOrderId", "createdAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RepairDiscount_organizationId_requestKey_key" ON "RepairDiscount"("organizationId", "requestKey");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_paymentId_repairOrderId_organizationId_fkey" FOREIGN KEY ("paymentId", "repairOrderId", "organizationId") REFERENCES "Payment"("id", "repairOrderId", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairDiscount" ADD CONSTRAINT "RepairDiscount_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "RepairDiscount" ADD CONSTRAINT "RepairDiscount_actorId_organizationId_fkey" FOREIGN KEY ("actorId", "organizationId") REFERENCES "OrganizationMember"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- Domain bounds and append-only financial history, including direct DB writes.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_positive" CHECK ("amountMinor" > 0), ADD CONSTRAINT "Payment_reason" CHECK (length(trim(reason)) > 0), ADD CONSTRAINT "Payment_method" CHECK (method IN ('CASH','BANK_TRANSFER','KASPI_MANUAL','OTHER'));
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_positive" CHECK ("amountMinor" > 0), ADD CONSTRAINT "Refund_reason" CHECK (length(trim(reason)) > 0);
ALTER TABLE "RepairDiscount" ADD CONSTRAINT "RepairDiscount_positive" CHECK ("amountMinor" > 0), ADD CONSTRAINT "RepairDiscount_reason" CHECK (length(trim(reason)) > 0);
CREATE FUNCTION "reject_financial_ledger_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Financial ledger is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "Payment_immutable" BEFORE UPDATE OR DELETE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "reject_financial_ledger_change"();
CREATE TRIGGER "Refund_immutable" BEFORE UPDATE OR DELETE ON "Refund" FOR EACH ROW EXECUTE FUNCTION "reject_financial_ledger_change"();
CREATE TRIGGER "RepairDiscount_immutable" BEFORE UPDATE OR DELETE ON "RepairDiscount" FOR EACH ROW EXECUTE FUNCTION "reject_financial_ledger_change"();
