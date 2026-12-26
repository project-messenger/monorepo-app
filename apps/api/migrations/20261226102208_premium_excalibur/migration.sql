-- Drizzle applies all pending migrations in one transaction. Rebuild the enum
-- instead of ALTER TYPE ... ADD VALUE, which cannot be used until commit.
CREATE TYPE "notification_type_new" AS ENUM('workspace_invitation', 'mention');--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "type" TYPE "notification_type_new" USING "type"::text::"notification_type_new";--> statement-breakpoint
DROP TYPE "notification_type";--> statement-breakpoint
ALTER TYPE "notification_type_new" RENAME TO "notification_type";--> statement-breakpoint
CREATE TABLE "message_mentions" (
	"message_id" bigint,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_mentions_pk" PRIMARY KEY("message_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "message_id" bigint;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "actor_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "invitation_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "message_mentions_user_id_idx" ON "message_mentions" ("user_id","conversation_id");--> statement-breakpoint
CREATE INDEX "message_mentions_conversation_id_idx" ON "message_mentions" ("conversation_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_mention_unique" ON "notifications" ("recipient_id","message_id") WHERE "type" = 'mention';--> statement-breakpoint
CREATE INDEX "notifications_message_id_idx" ON "notifications" ("message_id");--> statement-breakpoint
ALTER TABLE "message_mentions" ADD CONSTRAINT "message_mentions_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "message_mentions" ADD CONSTRAINT "message_mentions_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_users_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_conversation_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_fields" CHECK (("type" = 'workspace_invitation'
          AND "invitation_id" IS NOT NULL
          AND "conversation_id" IS NULL
          AND "message_id" IS NULL
          AND "actor_id" IS NULL)
        OR ("type" = 'mention'
          AND "invitation_id" IS NULL
          AND "conversation_id" IS NOT NULL
          AND "message_id" IS NOT NULL
          AND "actor_id" IS NOT NULL));