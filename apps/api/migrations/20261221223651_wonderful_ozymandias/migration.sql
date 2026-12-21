-- Drizzle applies all pending migrations in one transaction. A value added by
-- ALTER TYPE ... ADD VALUE cannot be used until the transaction commits, so the
-- enum is rebuilt with the new value instead (same approach as
-- 20261217132345_project_channels).
ALTER TABLE "messages" DROP CONSTRAINT "messages_author_by_kind";--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
CREATE TYPE "message_kind_new" AS ENUM('user', 'system', 'integration');--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" TYPE "message_kind_new" USING "kind"::text::"message_kind_new";--> statement-breakpoint
DROP TYPE "message_kind";--> statement-breakpoint
ALTER TYPE "message_kind_new" RENAME TO "message_kind";--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "kind" SET DEFAULT 'user'::"message_kind";--> statement-breakpoint
CREATE TABLE "github_pull_request_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"pull_request_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"root_message_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_pull_request_messages_pr_channel_unique" UNIQUE("pull_request_id","conversation_id")
);
--> statement-breakpoint
ALTER TABLE "github_pull_requests" ADD COLUMN "checks_notified_sha" text;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_pr_fk" FOREIGN KEY ("pull_request_id") REFERENCES "github_pull_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_conversation_fk" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_pull_request_messages" ADD CONSTRAINT "github_pull_request_messages_root_fk" FOREIGN KEY ("conversation_id","root_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_by_kind" CHECK (("kind" = 'user' AND "user_id" IS NOT NULL)
        OR ("kind" IN ('system', 'integration') AND "user_id" IS NULL));
