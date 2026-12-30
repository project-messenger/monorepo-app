-- Drizzle applies all pending migrations in one transaction. Rebuild the enum
-- instead of ALTER TYPE ... ADD VALUE, which cannot be used until commit.
-- The check and partial unique index mention the old enum type, so they are
-- dropped before the column type changes and recreated below.
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_fields";--> statement-breakpoint
DROP INDEX "notifications_mention_unique";--> statement-breakpoint
CREATE TYPE "notification_type_new" AS ENUM('workspace_invitation', 'mention', 'thread_reply');--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "notification_type_new" USING "type"::text::"notification_type_new";--> statement-breakpoint
DROP TYPE "notification_type";--> statement-breakpoint
ALTER TYPE "notification_type_new" RENAME TO "notification_type";--> statement-breakpoint
CREATE TABLE "thread_subscriptions" (
	"conversation_id" uuid NOT NULL,
	"root_message_id" bigint,
	"user_id" uuid,
	"last_read_seq" bigint DEFAULT 0 NOT NULL,
	"subscribed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thread_subscriptions_pk" PRIMARY KEY("root_message_id","user_id"),
	CONSTRAINT "thread_subscriptions_last_read_seq_non_negative" CHECK ("last_read_seq" >= 0)
);
--> statement-breakpoint
CREATE INDEX "thread_subscriptions_user_conversation_idx" ON "thread_subscriptions" ("user_id","conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_mention_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'mention';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_thread_reply_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'thread_reply';--> statement-breakpoint
ALTER TABLE "thread_subscriptions" ADD CONSTRAINT "thread_subscriptions_message_fk" FOREIGN KEY ("conversation_id","root_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "thread_subscriptions" ADD CONSTRAINT "thread_subscriptions_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_fields" CHECK (("type" = 'workspace_invitation'
          AND "invitation_id" IS NOT NULL
          AND "conversation_id" IS NULL
          AND "message_id" IS NULL
          AND "actor_id" IS NULL)
        OR ("type" = 'mention'
          AND "invitation_id" IS NULL
          AND "conversation_id" IS NOT NULL
          AND "message_id" IS NOT NULL
          AND "actor_id" IS NOT NULL)
        OR ("type" = 'thread_reply'
          AND "invitation_id" IS NULL
          AND "conversation_id" IS NOT NULL
          AND "message_id" IS NOT NULL));
