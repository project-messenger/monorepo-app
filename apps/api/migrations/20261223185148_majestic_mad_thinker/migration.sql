CREATE TABLE "github_pull_request_check_notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"pull_request_id" uuid NOT NULL,
	"head_sha" text NOT NULL,
	"state" "github_checks_state" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_pull_request_check_notifications_unique" UNIQUE("pull_request_id","head_sha","state"),
	CONSTRAINT "github_pull_request_check_notifications_final_state" CHECK ("state" <> 'pending'),
	CONSTRAINT "github_pull_request_check_notifications_head_sha_length" CHECK (char_length("head_sha") BETWEEN 40 AND 64)
);
--> statement-breakpoint
ALTER TABLE "github_pull_requests" DROP CONSTRAINT "github_pull_requests_checks_notified_state_has_sha";--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD COLUMN "reopened_processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD COLUMN "closed_processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "github_pull_requests" DROP COLUMN "checks_notified_sha";--> statement-breakpoint
ALTER TABLE "github_pull_requests" DROP COLUMN "checks_notified_state";--> statement-breakpoint
ALTER TABLE "github_pull_request_check_notifications" ADD CONSTRAINT "github_pull_request_check_notifications_pull_request_fk" FOREIGN KEY ("pull_request_id") REFERENCES "github_pull_requests"("id") ON DELETE CASCADE;