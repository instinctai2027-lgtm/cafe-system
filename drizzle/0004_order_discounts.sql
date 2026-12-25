CREATE TYPE "public"."discount_kind" AS ENUM('PERCENT', 'AMOUNT');--> statement-breakpoint
CREATE TABLE "order_discounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" "discount_kind" NOT NULL,
	"percent_bp" integer,
	"requested_minor" integer NOT NULL,
	"applied_minor" integer NOT NULL,
	"reason" text NOT NULL,
	"actor_user_id" uuid,
	"approved_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_discounts_applied_non_negative" CHECK ("order_discounts"."applied_minor" >= 0),
	CONSTRAINT "order_discounts_percent_shape" CHECK (("order_discounts"."kind" = 'PERCENT' AND "order_discounts"."percent_bp" IS NOT NULL AND "order_discounts"."percent_bp" > 0 AND "order_discounts"."percent_bp" <= 10000) OR ("order_discounts"."kind" = 'AMOUNT' AND "order_discounts"."percent_bp" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "order_discounts" ADD CONSTRAINT "order_discounts_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_discounts" ADD CONSTRAINT "order_discounts_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_discounts" ADD CONSTRAINT "order_discounts_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_discounts_order_uq" ON "order_discounts" USING btree ("tenant_id","order_id");