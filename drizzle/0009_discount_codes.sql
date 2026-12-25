CREATE TYPE "public"."discount_code_mode" AS ENUM('ONE_TIME', 'STANDING');--> statement-breakpoint
CREATE TABLE "discount_code_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"applied_minor" integer NOT NULL,
	"redeemed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discount_code_redemptions_applied_non_negative" CHECK ("discount_code_redemptions"."applied_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "discount_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"code" varchar(32) NOT NULL,
	"mode" "discount_code_mode" NOT NULL,
	"kind" "discount_kind" NOT NULL,
	"percent_bp" integer,
	"amount_minor" integer,
	"label" text NOT NULL,
	"reason" text NOT NULL,
	"max_uses" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discount_codes_code_shape" CHECK ("discount_codes"."code" = upper("discount_codes"."code") AND length("discount_codes"."code") >= 3),
	CONSTRAINT "discount_codes_used_non_negative" CHECK ("discount_codes"."used_count" >= 0),
	CONSTRAINT "discount_codes_value_shape" CHECK (("discount_codes"."kind" = 'PERCENT' AND "discount_codes"."percent_bp" IS NOT NULL AND "discount_codes"."percent_bp" > 0 AND "discount_codes"."percent_bp" <= 10000 AND "discount_codes"."amount_minor" IS NULL) OR ("discount_codes"."kind" = 'AMOUNT' AND "discount_codes"."amount_minor" IS NOT NULL AND "discount_codes"."amount_minor" > 0 AND "discount_codes"."percent_bp" IS NULL)),
	CONSTRAINT "discount_codes_uses_shape" CHECK (("discount_codes"."mode" = 'ONE_TIME' AND "discount_codes"."max_uses" = 1) OR ("discount_codes"."mode" = 'STANDING'))
);
--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_code_id_discount_codes_id_fk" FOREIGN KEY ("code_id") REFERENCES "public"."discount_codes"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_redeemed_by_user_id_users_id_fk" FOREIGN KEY ("redeemed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_code_redemptions" ADD CONSTRAINT "discount_code_redemptions_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_tenant_id_organizations_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discount_codes" ADD CONSTRAINT "discount_codes_org_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "discount_code_redemptions_order_uq" ON "discount_code_redemptions" USING btree ("tenant_id","order_id");--> statement-breakpoint
CREATE INDEX "discount_code_redemptions_code_idx" ON "discount_code_redemptions" USING btree ("tenant_id","code_id");--> statement-breakpoint
CREATE UNIQUE INDEX "discount_codes_tenant_id_uq" ON "discount_codes" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "discount_codes_tenant_code_uq" ON "discount_codes" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "discount_codes_tenant_branch_idx" ON "discount_codes" USING btree ("tenant_id","branch_id","created_at");