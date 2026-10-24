-- CreateTable
CREATE TABLE "AttachmentDeletion" (
    "id" UUID NOT NULL,
    "attachmentId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(3),
    "leaseToken" UUID,
    "errorCode" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AttachmentDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AttachmentDeletion_state_availableAt_leaseUntil_idx" ON "AttachmentDeletion"("state", "availableAt", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "AttachmentDeletion_attachmentId_organizationId_key" ON "AttachmentDeletion"("attachmentId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Attachment_id_organizationId_key" ON "Attachment"("id", "organizationId");

-- AddForeignKey
ALTER TABLE "AttachmentDeletion" ADD CONSTRAINT "AttachmentDeletion_attachmentId_organizationId_fkey" FOREIGN KEY ("attachmentId", "organizationId") REFERENCES "Attachment"("id", "organizationId") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "AttachmentDeletion" ADD CONSTRAINT "AttachmentDeletion_state_check"
CHECK (state IN ('PENDING', 'PROCESSING', 'RETRY', 'COMPLETED', 'DEAD') AND attempts BETWEEN 0 AND 5);
ALTER TABLE "AttachmentDeletion" ADD CONSTRAINT "AttachmentDeletion_lease_check"
CHECK ((state = 'PROCESSING') = ("leaseToken" IS NOT NULL AND "leaseUntil" IS NOT NULL)
    AND (("leaseToken" IS NULL) = ("leaseUntil" IS NULL)));
ALTER TABLE "AttachmentDeletion" ADD CONSTRAINT "AttachmentDeletion_completion_check"
CHECK ((state = 'COMPLETED') = ("completedAt" IS NOT NULL));
