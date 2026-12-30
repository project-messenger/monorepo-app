-- Drizzle applies all pending migrations in one transaction. A value added by
-- ALTER TYPE ... ADD VALUE cannot be used until the transaction commits, so the
-- enum is rebuilt with the new value instead (ADR-0025, ADR-0036). The tasks
-- source kind also uses this enum and has a foreign key to conversations, so
-- its check, default and foreign key are dropped before the type change and
-- recreated below.
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_dm_users";--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT "conversations_channel_fields";--> statement-breakpoint
DROP INDEX "conversations_self_unique";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_source_conversation_fk";--> statement-breakpoint
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_source_kind_channel";--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "source_conversation_kind" DROP DEFAULT;--> statement-breakpoint
CREATE TYPE "conversation_kind_new" AS ENUM('dm', 'channel', 'group', 'self', 'task');--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "kind" TYPE "conversation_kind_new" USING "kind"::text::"conversation_kind_new";--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "source_conversation_kind" TYPE "conversation_kind_new" USING "source_conversation_kind"::text::"conversation_kind_new";--> statement-breakpoint
DROP TYPE "conversation_kind";--> statement-breakpoint
ALTER TYPE "conversation_kind_new" RENAME TO "conversation_kind";--> statement-breakpoint
ALTER TABLE "tasks" ALTER COLUMN "source_conversation_kind" SET DEFAULT 'channel'::"conversation_kind";--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_kind_channel" CHECK ("source_conversation_kind" = 'channel');--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_dm_users" CHECK (("kind" = 'dm' AND "dm_user_a" IS NOT NULL AND "dm_user_b" IS NOT NULL
          AND "dm_user_a" < "dm_user_b")
        OR ("kind" <> 'dm' AND "dm_user_a" IS NULL AND "dm_user_b" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "task_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_task_id_unique" UNIQUE("task_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_id_project_id_unique" UNIQUE("id","project_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_task_fk" FOREIGN KEY ("task_id","project_id") REFERENCES "tasks"("id","project_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_task_fields" CHECK (("kind"::text = 'task' AND "task_id" IS NOT NULL)
        OR ("kind"::text <> 'task' AND "task_id" IS NULL));--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_channel_fields" CHECK (("kind"::text = 'channel' AND "project_id" IS NOT NULL
          AND "name" IS NOT NULL AND "is_private" IS NOT NULL)
        OR ("kind"::text = 'task' AND "project_id" IS NOT NULL
          AND "name" IS NULL AND "is_private" IS NULL)
        OR ("kind"::text NOT IN ('channel', 'task') AND "project_id" IS NULL
          AND "is_private" IS NULL));--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_self_unique" ON "conversations" ("workspace_id","owner_id") WHERE "kind" = 'self';--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_conversation_fk" FOREIGN KEY ("source_conversation_id","source_conversation_kind") REFERENCES "conversations"("id","kind");--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-174, ADR-0036): every existing task
-- gets its discussion conversation, and every current project member gets a
-- conversation_members row for it (the insert trigger starts them at the
-- conversation's current last_seq, 0).
INSERT INTO "conversations" ("workspace_id", "kind", "project_id", "task_id")
SELECT "projects"."workspace_id", 'task', "tasks"."project_id", "tasks"."id"
FROM "tasks"
JOIN "projects" ON "projects"."id" = "tasks"."project_id";--> statement-breakpoint
INSERT INTO "conversation_members" ("conversation_id", "user_id")
SELECT "conversations"."id", "project_members"."user_id"
FROM "conversations"
JOIN "project_members" ON "project_members"."project_id" = "conversations"."project_id"
WHERE "conversations"."kind" = 'task';--> statement-breakpoint
