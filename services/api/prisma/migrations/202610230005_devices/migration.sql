CREATE TABLE "Device" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "type" VARCHAR(100) NOT NULL,
    "manufacturer" VARCHAR(200) NOT NULL,
    "model" VARCHAR(200) NOT NULL,
    "serialNumber" VARCHAR(200),
    "archivedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Device_organizationId_customerId_idx" ON "Device"("organizationId", "customerId");
CREATE INDEX "Device_organizationId_archivedAt_model_id_idx" ON "Device"("organizationId", "archivedAt", "model", "id");
CREATE INDEX "Device_organizationId_createdAt_id_idx" ON "Device"("organizationId", "createdAt", "id");
CREATE INDEX "Device_organizationId_updatedAt_id_idx" ON "Device"("organizationId", "updatedAt", "id");
CREATE UNIQUE INDEX "Device_id_organizationId_key" ON "Device"("id", "organizationId");
ALTER TABLE "Device" ADD CONSTRAINT "Device_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE "Device" ADD CONSTRAINT "Device_customerId_organizationId_fkey" FOREIGN KEY ("customerId", "organizationId") REFERENCES "Customer"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;
