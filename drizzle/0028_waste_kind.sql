DO $$ BEGIN
  CREATE TYPE "public"."waste_kind" AS ENUM('WASTAGE', 'HOSPITALITY', 'STAFF');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD COLUMN IF NOT EXISTS "waste_kind" "waste_kind";
