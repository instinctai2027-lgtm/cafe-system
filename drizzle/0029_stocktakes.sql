DO $$ BEGIN
  CREATE TYPE "public"."stocktake_status" AS ENUM('OPEN', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stocktakes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "status" "stocktake_status" DEFAULT 'OPEN' NOT NULL,
  "note" text,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_by_user_id" uuid,
  "closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stocktakes_branch_idx" ON "stocktakes" ("tenant_id", "branch_id", "created_at" DESC);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_branch_fk" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_created_by_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stocktake_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "stocktake_id" uuid NOT NULL,
  "inventory_item_id" uuid NOT NULL,
  "expected_milli" integer DEFAULT 0 NOT NULL,
  "counted_milli" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "stocktake_lines_uq" ON "stocktake_lines" ("stocktake_id", "inventory_item_id");
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stocktake_lines" ADD CONSTRAINT "stocktake_lines_stocktake_fk" FOREIGN KEY ("stocktake_id") REFERENCES "stocktakes"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stocktake_lines" ADD CONSTRAINT "stocktake_lines_item_fk" FOREIGN KEY ("inventory_item_id") REFERENCES "inventory_items"("id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
