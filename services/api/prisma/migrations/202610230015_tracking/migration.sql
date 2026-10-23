-- CreateTable
CREATE TABLE "PublicTrackingToken" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "repairOrderId" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "scope" VARCHAR(30) NOT NULL DEFAULT 'TRACKING_READ',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicTrackingToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublicTrackingToken_tokenHash_key" ON "PublicTrackingToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PublicTrackingToken_organizationId_repairOrderId_idx" ON "PublicTrackingToken"("organizationId", "repairOrderId");

-- AddForeignKey
ALTER TABLE "PublicTrackingToken" ADD CONSTRAINT "PublicTrackingToken_repairOrderId_organizationId_fkey" FOREIGN KEY ("repairOrderId", "organizationId") REFERENCES "RepairOrder"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

