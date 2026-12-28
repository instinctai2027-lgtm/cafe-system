ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "edit_count" integer DEFAULT 0 NOT NULL;
