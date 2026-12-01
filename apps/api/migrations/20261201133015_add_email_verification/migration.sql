CREATE TABLE "email_verification_codes" (
	"user_id" uuid PRIMARY KEY,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "email_verification_codes" ADD CONSTRAINT "email_verification_codes_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
-- Written by hand, not by db:generate: accounts created before ADR-0017 had no
-- code to enter, so they count as verified. Otherwise a public register could
-- replace their password, as it does for an unverified account.
UPDATE "users" SET "email_verified_at" = "created_at";
