CREATE TYPE "github_check_kind" AS ENUM('check_suite', 'status');--> statement-breakpoint
CREATE TYPE "github_checks_state" AS ENUM('pending', 'success', 'failure', 'neutral');--> statement-breakpoint
CREATE TYPE "github_pull_request_state" AS ENUM('open', 'merged', 'closed');--> statement-breakpoint
CREATE TYPE "task_pull_request_source" AS ENUM('auto', 'manual');--> statement-breakpoint
-- Drizzle applies all pending migrations in one transaction. Rebuild the enum
-- instead of ALTER TYPE ... ADD VALUE, which cannot be used until commit.
ALTER TABLE "messages" DROP CONSTRAINT "messages_author_by_kind";--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
CREATE TYPE "message_kind_new" AS ENUM('user', 'system', 'integration');--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" TYPE "message_kind_new" USING "kind"::text::"message_kind_new";--> statement-breakpoint
DROP TYPE "message_kind";--> statement-breakpoint
ALTER TYPE "message_kind_new" RENAME TO "message_kind";--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" SET DEFAULT 'user'::"message_kind";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_by_kind" CHECK (("kind" = 'user' AND "user_id" IS NOT NULL)
        OR ("kind" IN ('system', 'integration') AND "user_id" IS NULL));--> statement-breakpoint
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
CREATE TABLE "github_pull_request_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"pull_request_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"root_message_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_pull_request_messages_pr_channel_unique" UNIQUE("pull_request_id","conversation_id")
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
	"checks_notified_sha" text,
	"checks_notified_state" "github_checks_state",
	"merge_processed_at" timestamp with time zone,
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
	CONSTRAINT "github_pull_requests_checks_notified_state_has_sha" CHECK ("checks_notified_state" IS NULL OR "checks_notified_sha" IS NOT NULL),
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
CREATE INDEX "github_pull_requests_connection_head_sha_idx" ON "github_pull_requests" ("connection_id","head_sha");--> statement-breakpoint
CREATE INDEX "task_pull_requests_pull_request_idx" ON "task_pull_requests" ("pull_request_id");--> statement-breakpoint
ALTER TABLE "github_checks" ADD CONSTRAINT "github_checks_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "github_connections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_pr_fk" FOREIGN KEY ("pull_request_id") REFERENCES "github_pull_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_conversation_fk" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_root_fk" FOREIGN KEY ("conversation_id","root_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD CONSTRAINT "github_pull_requests_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "github_connections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_pull_requests" ADD CONSTRAINT "task_pull_requests_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_pull_requests" ADD CONSTRAINT "task_pull_requests_pull_request_id_fk" FOREIGN KEY ("pull_request_id") REFERENCES "github_pull_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
