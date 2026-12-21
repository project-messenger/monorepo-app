CREATE TYPE "github_check_kind" AS ENUM('check_suite', 'status');--> statement-breakpoint
CREATE TYPE "github_checks_state" AS ENUM('pending', 'success', 'failure', 'neutral');--> statement-breakpoint
CREATE TYPE "github_pull_request_state" AS ENUM('open', 'merged', 'closed');--> statement-breakpoint
CREATE TYPE "task_pull_request_source" AS ENUM('auto', 'manual');--> statement-breakpoint
CREATE TABLE "github_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"connection_id" uuid NOT NULL,
	"head_sha" text NOT NULL,
	"kind" "github_check_kind" NOT NULL,
	"external_key" text NOT NULL,
	"state" "github_checks_state" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_checks_connection_commit_key_unique" UNIQUE("connection_id","head_sha","kind","external_key"),
	CONSTRAINT "github_checks_external_key_length" CHECK (char_length("external_key") BETWEEN 1 AND 255),
	CONSTRAINT "github_checks_head_sha_length" CHECK (char_length("head_sha") BETWEEN 40 AND 64)
);
--> statement-breakpoint
CREATE TABLE "github_pull_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"connection_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"html_url" text NOT NULL,
	"author_login" text NOT NULL,
	"author_avatar_url" text,
	"state" "github_pull_request_state" NOT NULL,
	"is_draft" boolean DEFAULT false NOT NULL,
	"head_sha" text NOT NULL,
	"checks_state" "github_checks_state",
	"checks_total" integer,
	"checks_passed" integer,
	"checks_failed" integer,
	"checks_pending" integer,
	"checks_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"merged_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "github_pull_requests_connection_number_unique" UNIQUE("connection_id","number"),
	CONSTRAINT "github_pull_requests_positive_number" CHECK ("number" > 0),
	CONSTRAINT "github_pull_requests_checks_all_or_none" CHECK (("checks_state" IS NULL
          AND "checks_total" IS NULL
          AND "checks_passed" IS NULL
          AND "checks_failed" IS NULL
          AND "checks_pending" IS NULL
          AND "checks_updated_at" IS NULL)
        OR ("checks_state" IS NOT NULL
          AND "checks_total" IS NOT NULL
          AND "checks_passed" IS NOT NULL
          AND "checks_failed" IS NOT NULL
          AND "checks_pending" IS NOT NULL
          AND "checks_updated_at" IS NOT NULL)),
	CONSTRAINT "github_pull_requests_checks_counts" CHECK ("checks_total" IS NULL
        OR ("checks_total" >= 0 AND "checks_passed" >= 0
          AND "checks_failed" >= 0 AND "checks_pending" >= 0
          AND "checks_passed" + "checks_failed" + "checks_pending" <= "checks_total"))
);
--> statement-breakpoint
CREATE TABLE "github_webhook_deliveries" (
	"delivery_id" text PRIMARY KEY,
	"event" text NOT NULL,
	"action" text,
	"repository_id" bigint,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_webhook_deliveries_delivery_id_length" CHECK (char_length("delivery_id") BETWEEN 1 AND 255),
	CONSTRAINT "github_webhook_deliveries_event_length" CHECK (char_length("event") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "task_pull_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"task_id" uuid NOT NULL,
	"pull_request_id" uuid NOT NULL,
	"source" "task_pull_request_source" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "task_pull_requests_task_pull_request_unique" UNIQUE("task_id","pull_request_id")
);
--> statement-breakpoint
CREATE INDEX "task_pull_requests_pull_request_idx" ON "task_pull_requests" ("pull_request_id");--> statement-breakpoint
ALTER TABLE "github_checks" ADD CONSTRAINT "github_checks_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "github_connections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "github_connections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_pull_requests" ADD CONSTRAINT "task_pull_requests_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_pull_requests" ADD CONSTRAINT "task_pull_requests_pull_request_id_fk" FOREIGN KEY ("pull_request_id") REFERENCES "github_pull_requests"("id") ON DELETE CASCADE;