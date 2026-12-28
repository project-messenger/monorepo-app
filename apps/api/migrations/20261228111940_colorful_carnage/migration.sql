ALTER TABLE "conversation_members" ADD COLUMN "last_read_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_members" ADD CONSTRAINT "conversation_members_last_read_seq_non_negative" CHECK ("last_read_seq" >= 0);--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-150): existing members start with
-- everything read, so old messages do not suddenly become unread. Only
-- messages with a greater seq after this migration are unread.
UPDATE "conversation_members"
SET "last_read_seq" = "conversations"."last_seq"
FROM "conversations"
WHERE "conversations"."id" = "conversation_members"."conversation_id";--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-150): a new member starts at the
-- conversation's current last_seq. The trigger also covers the old API during
-- a rolling deploy: after the migration it still inserts members without
-- last_read_seq, which would otherwise get the default 0 and see old history
-- as unread. An explicit non-zero mark (all current inserts) is left as is.
-- The conversation row is locked while reading last_seq, so a concurrent
-- send commits first and its message is not immediately unread for the new
-- member (the same lock as conversationLastReadSeqSubquery()).
CREATE FUNCTION "conversation_members_set_last_read_seq"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."last_read_seq" = 0 THEN
    SELECT "last_seq" INTO NEW."last_read_seq"
    FROM "conversations"
    WHERE "id" = NEW."conversation_id"
    FOR UPDATE;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "conversation_members_set_last_read_seq"
BEFORE INSERT ON "conversation_members"
FOR EACH ROW
EXECUTE FUNCTION "conversation_members_set_last_read_seq"();
