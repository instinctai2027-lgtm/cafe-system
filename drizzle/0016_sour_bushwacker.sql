CREATE TYPE "public"."manager_call_status" AS ENUM('OPEN', 'ACKNOWLEDGED');--> statement-breakpoint
CREATE TABLE "manager_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"called_by_user_id" uuid NOT NULL,
	"called_by_name" text NOT NULL,
	"status" "manager_call_status" DEFAULT 'OPEN' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by_user_id" uuid
);
--> statement-breakpoint
ALTER TABLE "manager_calls" ADD CONSTRAINT "manager_calls_tenant_id_organizations_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manager_calls" ADD CONSTRAINT "manager_calls_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "manager_calls_branch_status_idx" ON "manager_calls" USING btree ("tenant_id","branch_id","status","created_at");