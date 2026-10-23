-- Required for substring ILIKE indexes; existing rows and indexes are preserved.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

-- CreateIndex
CREATE INDEX "RepairOrder_workspace_order_idx" ON "RepairOrder"("organizationId", "acceptedAt" DESC, "id");

-- CreateIndex
CREATE INDEX "RepairOrder_number_search_idx" ON "RepairOrder" USING GIN ("number" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "RepairOrder_issue_search_idx" ON "RepairOrder" USING GIN ("reportedIssue" public.gin_trgm_ops);

