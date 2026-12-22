CREATE TABLE "github_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL CONSTRAINT "github_connections_project_id_unique" UNIQUE,
	"installation_id" bigint NOT NULL,
	"repository_id" bigint NOT NULL CONSTRAINT "github_connections_repository_id_unique" UNIQUE,
	"repository_full_name" text NOT NULL,
	"repository_private" boolean NOT NULL,
	"repository_default_branch" text NOT NULL,
	"repository_html_url" text NOT NULL,
	"channel_id" uuid NOT NULL,
	"opened_status_id" uuid,
	"reopened_status_id" uuid,
	"merged_status_id" uuid,
	"closed_status_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "github_connections_positive_ids" CHECK ("installation_id" > 0 AND "repository_id" > 0)
);
--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD COLUMN "access_token_encrypted" text;--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD COLUMN "refresh_token_encrypted" text;--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD COLUMN "access_token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD COLUMN "refresh_token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD COLUMN "token_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_project_id_unique" UNIQUE("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_channel_fk" FOREIGN KEY ("channel_id","project_id") REFERENCES "conversations"("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_opened_status_fk" FOREIGN KEY ("opened_status_id","project_id") REFERENCES "task_statuses"("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_reopened_status_fk" FOREIGN KEY ("reopened_status_id","project_id") REFERENCES "task_statuses"("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_merged_status_fk" FOREIGN KEY ("merged_status_id","project_id") REFERENCES "task_statuses"("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_closed_status_fk" FOREIGN KEY ("closed_status_id","project_id") REFERENCES "task_statuses"("id","project_id");--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "user_github_accounts" ADD CONSTRAINT "user_github_accounts_tokens_all_or_none" CHECK (("access_token_encrypted" IS NULL
          AND "refresh_token_encrypted" IS NULL
          AND "access_token_expires_at" IS NULL
          AND "refresh_token_expires_at" IS NULL
          AND "token_updated_at" IS NULL)
        OR ("access_token_encrypted" IS NOT NULL
          AND "refresh_token_encrypted" IS NOT NULL
          AND "access_token_expires_at" IS NOT NULL
          AND "refresh_token_expires_at" IS NOT NULL
          AND "token_updated_at" IS NOT NULL));