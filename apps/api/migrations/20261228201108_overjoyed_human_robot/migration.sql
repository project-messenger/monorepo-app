CREATE TABLE "message_pins" (
	"message_id" bigint,
	"conversation_id" uuid,
	"pinned_by" uuid NOT NULL,
	"pinned_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "message_pins_pk" PRIMARY KEY("conversation_id","message_id")
);
--> statement-breakpoint
CREATE INDEX "message_pins_conversation_pinned_idx" ON "message_pins" ("conversation_id","pinned_at","message_id");--> statement-breakpoint
CREATE INDEX "message_pins_pinned_by_idx" ON "message_pins" ("pinned_by");--> statement-breakpoint
ALTER TABLE "message_pins" ADD CONSTRAINT "message_pins_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "message_pins" ADD CONSTRAINT "message_pins_pinned_by_fk" FOREIGN KEY ("pinned_by") REFERENCES "users"("id") ON DELETE CASCADE;