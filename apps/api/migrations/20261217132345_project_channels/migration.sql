CREATE TYPE "message_kind" AS ENUM('user', 'system');--> statement-breakpoint
-- Drizzle applies all pending migrations in one transaction. A value added by
-- ALTER TYPE ... ADD VALUE cannot be used until the transaction commits, so the
-- enum is rebuilt with the new value instead: a type created in this
-- transaction can be used by its own statements at once.
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_dm_users";--> statement-breakpoint
CREATE TYPE "conversation_kind_new" AS ENUM('dm', 'channel');--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "kind" TYPE "conversation_kind_new" USING "kind"::text::"conversation_kind_new";--> statement-breakpoint
DROP TYPE "conversation_kind";--> statement-breakpoint
ALTER TYPE "conversation_kind_new" RENAME TO "conversation_kind";--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_dm_users" CHECK (("kind" = 'dm' AND "dm_user_a" IS NOT NULL AND "dm_user_b" IS NOT NULL
          AND "dm_user_a" < "dm_user_b")
        OR ("kind" <> 'dm' AND "dm_user_a" IS NULL AND "dm_user_b" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "is_private" boolean;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "kind" "message_kind" DEFAULT 'user'::"message_kind" NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_project_name_unique" ON "conversations" ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "conversations_project_id_idx" ON "conversations" ("project_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "projects"("id","workspace_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_fields" CHECK (("kind"::text = 'channel' AND "project_id" IS NOT NULL
          AND "name" IS NOT NULL AND "is_private" IS NOT NULL)
        OR ("kind"::text <> 'channel' AND "project_id" IS NULL
          AND "name" IS NULL AND "is_private" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_name_length" CHECK ("name" IS NULL OR char_length("name") BETWEEN 1 AND 100);--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_by_kind" CHECK (("kind" = 'user' AND "user_id" IS NOT NULL)
        OR ("kind" = 'system' AND "user_id" IS NULL));--> statement-breakpoint
-- Written by hand, not by db:generate: every existing project gets the
-- default public channel "Обсуждения" (KAN-106), with all its members in it.
INSERT INTO "conversations" ("workspace_id", "kind", "project_id", "name", "is_private")
SELECT "workspace_id", 'channel', "id", 'Обсуждения', false
FROM "projects"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "conversation_members" ("conversation_id", "user_id")
SELECT c."id", pm."user_id"
FROM "conversations" c
JOIN "project_members" pm
  ON pm."project_id" = c."project_id" AND pm."workspace_id" = c."workspace_id"
WHERE c."project_id" IS NOT NULL
ON CONFLICT DO NOTHING;
