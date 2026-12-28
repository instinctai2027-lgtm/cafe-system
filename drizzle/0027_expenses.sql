DO $$ BEGIN
  CREATE TYPE "public"."expense_category" AS ENUM('OPERATING', 'PURCHASES', 'SALARIES', 'RENT', 'UTILITIES', 'MAINTENANCE', 'MARKETING', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "expenses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "branch_id" uuid NOT NULL,
  "category" "expense_category" NOT NULL,
  "description" text NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" char(3) NOT NULL,
  "spent_at" timestamp with time zone NOT NULL,
  "paid_via" text,
  "receipt_ref" text,
  "is_owner_draw" boolean DEFAULT false NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "expenses_amount_positive" CHECK ("amount_minor" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "expenses_branch_spent_idx" ON "expenses" ("tenant_id", "branch_id", "spent_at" DESC);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "expenses" ADD CONSTRAINT "expenses_branch_fk" FOREIGN KEY ("tenant_id", "branch_id") REFERENCES "branches"("tenant_id", "id") ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "expenses" ADD CONSTRAINT "expenses_created_by_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
