ALTER TYPE "public"."role_code" ADD VALUE 'OWNER' BEFORE 'BRANCH_MANAGER';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;