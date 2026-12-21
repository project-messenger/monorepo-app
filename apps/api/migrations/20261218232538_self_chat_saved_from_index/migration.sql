CREATE INDEX "messages_saved_from_idx" ON "messages" ("saved_from_conversation_id","saved_from_message_id") WHERE "saved_from_conversation_id" IS NOT NULL;
--> statement-breakpoint
-- Clearing a saved-from link (ON DELETE SET NULL) changes the copy's state.
-- Give the copy a new change_seq from its conversation's counter in the same
-- transaction, so message:sync returns the copy with savedFrom: null instead
-- of leaving a stale link on clients (ADR-0011, KAN-108).
CREATE FUNCTION "messages_saved_from_clear"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  next_change_seq bigint;
BEGIN
  IF (OLD."saved_from_conversation_id" IS DISTINCT FROM NEW."saved_from_conversation_id")
     OR (OLD."saved_from_message_id" IS DISTINCT FROM NEW."saved_from_message_id") THEN
    UPDATE "conversations"
       SET "last_seq" = "last_seq" + 1
     WHERE "id" = NEW."conversation_id"
    RETURNING "last_seq" INTO next_change_seq;
    IF next_change_seq IS NOT NULL THEN
      NEW."change_seq" := next_change_seq;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "messages_saved_from_clear"
BEFORE UPDATE OF "saved_from_conversation_id", "saved_from_message_id" ON "messages"
FOR EACH ROW
EXECUTE FUNCTION "messages_saved_from_clear"();
