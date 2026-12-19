-- Drizzle applies all pending migrations in one transaction. A value added by
-- ALTER TYPE ... ADD VALUE cannot be used until the transaction commits, so the
-- enum is rebuilt with the new value instead: a type created in this
-- transaction can be used by its own statements at once (ADR-0025).
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_dm_users";--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_channel_fields";--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_group_fields";--> statement-breakpoint
CREATE TYPE "conversation_kind_new" AS ENUM('dm', 'channel', 'group', 'self');--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "kind" TYPE "conversation_kind_new" USING "kind"::text::"conversation_kind_new";--> statement-breakpoint
DROP TYPE "conversation_kind";--> statement-breakpoint
ALTER TYPE "conversation_kind_new" RENAME TO "conversation_kind";--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_dm_users" CHECK (("kind" = 'dm' AND "dm_user_a" IS NOT NULL AND "dm_user_b" IS NOT NULL
          AND "dm_user_a" < "dm_user_b")
        OR ("kind" <> 'dm' AND "dm_user_a" IS NULL AND "dm_user_b" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_fields" CHECK (("kind"::text = 'channel' AND "project_id" IS NOT NULL
          AND "name" IS NOT NULL AND "is_private" IS NOT NULL)
        OR ("kind"::text <> 'channel' AND "project_id" IS NULL
          AND "is_private" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_owner_fields" CHECK (("kind"::text IN ('group', 'self') AND "owner_id" IS NOT NULL)
        OR ("kind"::text NOT IN ('group', 'self') AND "owner_id" IS NULL));--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "saved_from_conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "saved_from_message_id" bigint;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_self_unique" ON "conversations" ("workspace_id","owner_id") WHERE "kind" = 'self';--> statement-breakpoint
CREATE UNIQUE INDEX "messages_conversation_id_id_unique" ON "messages" ("conversation_id","id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_saved_from_fk" FOREIGN KEY ("saved_from_conversation_id","saved_from_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_saved_from_pair" CHECK (("saved_from_conversation_id" IS NULL) = ("saved_from_message_id" IS NULL));--> statement-breakpoint
