CREATE TYPE "message_reaction_emoji" AS ENUM('👍', '❤️', '😂', '🎉', '👀', '✅');--> statement-breakpoint
CREATE TABLE "message_reactions" (
	"message_id" bigint,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid,
	"emoji" "message_reaction_emoji",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_reactions_pk" PRIMARY KEY("message_id","user_id","emoji")
);
--> statement-breakpoint
CREATE INDEX "message_reactions_user_id_idx" ON "message_reactions" ("user_id","conversation_id");--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_message_fk" FOREIGN KEY ("conversation_id","message_id") REFERENCES "messages"("conversation_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;