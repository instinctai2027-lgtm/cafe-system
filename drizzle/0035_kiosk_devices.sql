-- One credential per kiosk instead of one code per branch.
--
-- New table only. The branch-level kiosk token column stays where it is (nothing
-- is dropped here), but ordering stops accepting it: a kiosk must be a row in this
-- table. Rolling back is dropping the table; the branch column is untouched.

CREATE TABLE IF NOT EXISTS "kiosk_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"label" text NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" varchar(12) NOT NULL,
	"expires_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"last_seen_ip" text,
	"order_count" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoked_reason" text
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "kiosk_devices" ADD CONSTRAINT "kiosk_devices_tenant_id_organizations_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "kiosk_devices" ADD CONSTRAINT "kiosk_devices_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "kiosk_devices_token_uq" ON "kiosk_devices" USING btree ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kiosk_devices_branch_idx" ON "kiosk_devices" USING btree ("tenant_id","branch_id");
