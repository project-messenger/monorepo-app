ALTER TABLE "github_pull_requests" ADD COLUMN "reopened_processed_delivery_id" text;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD COLUMN "closed_processed_delivery_id" text;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_reopened_delivery_id_length" CHECK ("reopened_processed_delivery_id" IS NULL
        OR char_length("reopened_processed_delivery_id") BETWEEN 1 AND 255);--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_closed_delivery_id_length" CHECK ("closed_processed_delivery_id" IS NULL
        OR char_length("closed_processed_delivery_id") BETWEEN 1 AND 255);