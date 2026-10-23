-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "customerVisible" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "customerVisible" BOOLEAN NOT NULL DEFAULT false;

