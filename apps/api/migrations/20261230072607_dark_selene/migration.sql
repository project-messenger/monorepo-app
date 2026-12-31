-- Drizzle applies all pending migrations in one transaction. Rebuild the enum
-- instead of ALTER TYPE ... ADD VALUE, which cannot be used by the new CHECK
-- and partial indexes in the same transaction. The check and partial unique
-- indexes mention the old enum type, so drop them before changing the column
-- type and recreate them below.
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type_fields";--> statement-breakpoint
DROP INDEX "notifications_mention_unique";--> statement-breakpoint
DROP INDEX "notifications_thread_reply_unique";--> statement-breakpoint
CREATE TYPE "notification_type_new" AS ENUM('workspace_invitation', 'mention', 'thread_reply', 'reply');--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "notification_type_new" USING "type"::text::"notification_type_new";--> statement-breakpoint
DROP TYPE "notification_type";--> statement-breakpoint
ALTER TYPE "notification_type_new" RENAME TO "notification_type";--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reply_to_message_id" bigint;--> statement-breakpoint
CREATE INDEX "messages_reply_to_idx" ON "messages" ("conversation_id","reply_to_message_id") WHERE "reply_to_message_id" IS NOT NULL;--> statement-breakpoint
-- Drizzle generates ON DELETE SET NULL for every column of the composite FK,
-- which would also try to null the NOT NULL conversation_id. PostgreSQL 15+
-- accepts the column list; only the quote link is cleared on a physical delete.
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_fk" FOREIGN KEY ("conversation_id","reply_to_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE SET NULL ("reply_to_message_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_not_self" CHECK ("reply_to_message_id" IS NULL OR "reply_to_message_id" <> "id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_mention_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'mention';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_thread_reply_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'thread_reply';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_reply_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'reply';--> statement-breakpoint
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
          AND "message_id" IS NOT NULL)
        OR ("type" = 'reply'
          AND "invitation_id" IS NULL
          AND "conversation_id" IS NOT NULL
          AND "message_id" IS NOT NULL
          AND "actor_id" IS NOT NULL));
