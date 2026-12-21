ALTER TYPE "task_history_field" ADD VALUE 'blocked' BEFORE 'archived';--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "blocked_reason" text;--> statement-breakpoint
CREATE INDEX "task_statuses_project_position_idx" ON "task_statuses" ("project_id","position","id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_blocked_reason_length" CHECK ("blocked_reason" IS NULL OR char_length("blocked_reason") BETWEEN 1 AND 200);