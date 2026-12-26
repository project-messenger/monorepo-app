ALTER TABLE "messages" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_text_length", ADD CONSTRAINT "messages_text_length" CHECK (("deleted_at" IS NOT NULL AND "text" = '')
        OR ("deleted_at" IS NULL AND char_length("text") BETWEEN 1 AND 4000));