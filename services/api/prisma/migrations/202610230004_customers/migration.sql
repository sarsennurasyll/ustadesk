CREATE TABLE "Customer" (
 "id" UUID NOT NULL, "organizationId" UUID NOT NULL,
 "name" VARCHAR(200) NOT NULL, "phone" VARCHAR(16) NOT NULL,
 "email" VARCHAR(254), "notes" VARCHAR(4000),
 "archivedAt" TIMESTAMPTZ(3), "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL,
 CONSTRAINT "Customer_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "Customer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
 CONSTRAINT "Customer_phone_check" CHECK ("phone" ~ '^\+[1-9][0-9]{7,14}$')
);
CREATE UNIQUE INDEX "Customer_id_organizationId_key" ON "Customer"("id", "organizationId");
CREATE INDEX "Customer_organizationId_phone_idx" ON "Customer"("organizationId", "phone");
CREATE INDEX "Customer_organizationId_archivedAt_name_id_idx" ON "Customer"("organizationId", "archivedAt", "name", "id");
CREATE INDEX "Customer_organizationId_createdAt_id_idx" ON "Customer"("organizationId", "createdAt", "id");
CREATE INDEX "Customer_organizationId_updatedAt_id_idx" ON "Customer"("organizationId", "updatedAt", "id");
