ALTER TABLE "github_checks" ADD COLUMN "event_id" bigint;--> statement-breakpoint
ALTER TABLE "github_connections" ADD COLUMN "repository_metadata_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_connections" ADD COLUMN "repository_visibility_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD COLUMN "opened_processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_checks" ADD CONSTRAINT "github_checks_event_id_positive" CHECK ("event_id" IS NULL OR "event_id" > 0);