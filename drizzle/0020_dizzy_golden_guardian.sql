DELETE FROM "display_state";--> statement-breakpoint
ALTER TABLE "display_state" DROP CONSTRAINT "display_state_branch_uq";--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "loyalty_points_per_unit" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "loyalty_max_redeem_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "display_state" ADD COLUMN "user_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "display_state" ADD COLUMN "payment_mode" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "wallet_number" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "instapay_handle" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "display_token" text;--> statement-breakpoint
CREATE UNIQUE INDEX "users_display_token_uq" ON "users" USING btree ("display_token") WHERE "users"."display_token" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "display_state" ADD CONSTRAINT "display_state_user_uq" UNIQUE("user_id");--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_loyalty_points_range" CHECK ("branches"."loyalty_points_per_unit" >= 0 AND "branches"."loyalty_points_per_unit" <= 100000);--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_loyalty_max_redeem_range" CHECK ("branches"."loyalty_max_redeem_bp" >= 0 AND "branches"."loyalty_max_redeem_bp" <= 10000);