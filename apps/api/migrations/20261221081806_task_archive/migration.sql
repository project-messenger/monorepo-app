ALTER TYPE "task_history_field" ADD VALUE 'archived';--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "archived_at" timestamp with time zone;