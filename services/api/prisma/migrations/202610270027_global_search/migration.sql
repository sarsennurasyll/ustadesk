-- CreateIndex
CREATE INDEX "Customer_name_search_idx" ON "Customer" USING GIN ("name" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Customer_phone_search_idx" ON "Customer" USING GIN ("phone" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Device_serial_search_idx" ON "Device" USING GIN ("serialNumber" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Device_model_search_idx" ON "Device" USING GIN ("model" public.gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Device_manufacturer_search_idx" ON "Device" USING GIN ("manufacturer" public.gin_trgm_ops);

