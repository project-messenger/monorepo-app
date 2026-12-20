ALTER TABLE "messages" ADD COLUMN "parent_id" bigint;--> statement-breakpoint
CREATE INDEX "messages_thread_replies_idx" ON "messages" ("conversation_id","parent_id","seq") WHERE "parent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "messages_root_history_idx" ON "messages" ("conversation_id","seq") WHERE "parent_id" IS NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_parent_id_fk" FOREIGN KEY ("conversation_id","parent_id") REFERENCES "messages"("conversation_id","id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_parent_not_self" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");