CREATE TABLE "alert_state" (
	"id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"fingerprint" text,
	"last_sent_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "error_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"code" text,
	"tenant_id" uuid
);
--> statement-breakpoint
CREATE TABLE "health_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"checks" jsonb NOT NULL,
	"source" text DEFAULT 'monitor' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "error_events_occurred_at_idx" ON "error_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "health_samples_taken_at_idx" ON "health_samples" USING btree ("taken_at");