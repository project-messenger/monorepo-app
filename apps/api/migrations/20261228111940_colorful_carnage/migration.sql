ALTER TABLE "conversation_members" ADD COLUMN "last_read_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_last_read_seq_non_negative" CHECK ("last_read_seq" >= 0);--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-150): existing members start with
-- everything read, so old messages do not suddenly become unread. Only
-- messages with a greater seq after this migration are unread.
UPDATE "conversation_members"
SET "last_read_seq" = "conversations"."last_seq"
FROM "conversations"
WHERE "conversations"."id" = "conversation_members"."conversation_id";