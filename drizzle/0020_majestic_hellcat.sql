ALTER TABLE "branches" ADD COLUMN "loyalty_points_per_unit" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "loyalty_max_redeem_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "wallet_number" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "instapay_handle" text;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_loyalty_points_range" CHECK ("branches"."loyalty_points_per_unit" >= 0 AND "branches"."loyalty_points_per_unit" <= 100000);--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_loyalty_max_redeem_range" CHECK ("branches"."loyalty_max_redeem_bp" >= 0 AND "branches"."loyalty_max_redeem_bp" <= 10000);