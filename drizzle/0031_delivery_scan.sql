ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "delivery_scan_required" boolean DEFAULT true NOT NULL;
