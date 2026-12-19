CREATE TYPE "task_history_field" AS ENUM('title', 'description', 'status', 'priority', 'dueDate', 'assignee');--> statement-breakpoint
CREATE TYPE "task_priority" AS ENUM('low', 'medium', 'high', 'urgent');--> statement-breakpoint
CREATE TABLE "task_checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"task_id" uuid NOT NULL,
	"text" text NOT NULL,
	"is_done" boolean DEFAULT false NOT NULL,
	"position" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_checklist_items_text_length" CHECK (char_length("text") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "task_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"task_id" uuid NOT NULL,
	"user_id" uuid,
	"field" "task_history_field" NOT NULL,
	"old_value" jsonb,
	"new_value" jsonb,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_statuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_statuses_id_project_id_unique" UNIQUE("id","project_id"),
	CONSTRAINT "task_statuses_name_length" CHECK (char_length("name") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"project_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"assignee_id" uuid,
	"priority" "task_priority" DEFAULT 'medium'::"task_priority" NOT NULL,
	"due_date" date,
	"position" bigint NOT NULL,
	"source_conversation_kind" "conversation_kind" DEFAULT 'channel'::"conversation_kind" NOT NULL,
	"source_conversation_id" uuid,
	"source_message_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tasks_project_number_unique" UNIQUE("project_id","number"),
	CONSTRAINT "tasks_title_length" CHECK (char_length("title") BETWEEN 1 AND 200),
	CONSTRAINT "tasks_description_length" CHECK (char_length("description") BETWEEN 0 AND 10000),
	CONSTRAINT "tasks_source_kind_channel" CHECK ("source_conversation_kind" = 'channel'),
	CONSTRAINT "tasks_source_pair" CHECK (("source_conversation_id" IS NULL) = ("source_message_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "key" text;--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-122): the transliteration and key
-- shape shared by the backfill and the compatibility trigger. Keeps only A-Z
-- and 0-9, upper case, up to 10 characters; an empty result or a digit at the
-- start uses base P. A numeric suffix is appended within 10 characters.
CREATE FUNCTION "project_key_base"(raw_name text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  raw text;
BEGIN
  raw := upper(coalesce(raw_name, ''));
  raw := replace(raw, 'Щ', 'SHCH');
  raw := replace(raw, 'Ж', 'ZH');
  raw := replace(raw, 'Х', 'KH');
  raw := replace(raw, 'Ц', 'TS');
  raw := replace(raw, 'Ч', 'CH');
  raw := replace(raw, 'Ш', 'SH');
  raw := replace(raw, 'Ю', 'YU');
  raw := replace(raw, 'Я', 'YA');
  raw := replace(raw, 'Ё', 'E');
  raw := replace(raw, 'Й', 'I');
  raw := replace(raw, 'Ъ', '');
  raw := replace(raw, 'Ы', 'Y');
  raw := replace(raw, 'Ь', '');
  raw := replace(raw, 'Э', 'E');
  raw := replace(raw, 'А', 'A');
  raw := replace(raw, 'Б', 'B');
  raw := replace(raw, 'В', 'V');
  raw := replace(raw, 'Г', 'G');
  raw := replace(raw, 'Д', 'D');
  raw := replace(raw, 'Е', 'E');
  raw := replace(raw, 'З', 'Z');
  raw := replace(raw, 'И', 'I');
  raw := replace(raw, 'К', 'K');
  raw := replace(raw, 'Л', 'L');
  raw := replace(raw, 'М', 'M');
  raw := replace(raw, 'Н', 'N');
  raw := replace(raw, 'О', 'O');
  raw := replace(raw, 'П', 'P');
  raw := replace(raw, 'Р', 'R');
  raw := replace(raw, 'С', 'S');
  raw := replace(raw, 'Т', 'T');
  raw := replace(raw, 'У', 'U');
  raw := replace(raw, 'Ф', 'F');
  raw := replace(raw, 'Ї', 'YI');
  raw := replace(raw, 'Є', 'YE');
  raw := replace(raw, 'І', 'I');
  raw := replace(raw, 'Ґ', 'G');
  raw := regexp_replace(raw, '[^A-Z0-9]', '', 'g');
  raw := left(raw, 10);
  IF raw = '' OR raw !~ '^[A-Z]' THEN
    RETURN 'P';
  END IF;
  RETURN raw;
END;
$$;
--> statement-breakpoint
-- Written by hand (KAN-122): an API version without tasks inserts projects
-- with name and description only. Fill the key here so both API versions can
-- create projects during a rolling deploy; the workspace lock serializes
-- generation, and projects_workspace_id_key_unique rejects a duplicate key
-- that was written explicitly.
CREATE FUNCTION "projects_key_fill"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  base text;
  candidate text;
  suffix integer;
BEGIN
  IF NEW."key" IS NOT NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('projects_key:' || NEW."workspace_id"::text));
  base := project_key_base(NEW."name");
  candidate := base;
  IF char_length(base) < 2 THEN
    suffix := 1;
  ELSE
    suffix := 2;
  END IF;
  WHILE char_length(candidate) < 2
    OR EXISTS (
      SELECT 1 FROM projects q
      WHERE q.workspace_id = NEW."workspace_id" AND q.key = candidate
    )
  LOOP
    IF char_length(suffix::text) >= 10 THEN
      candidate := 'P' || left(suffix::text, 9);
    ELSE
      candidate := left(base, 10 - char_length(suffix::text)) || suffix::text;
    END IF;
    suffix := suffix + 1;
  END LOOP;
  NEW."key" := candidate;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "projects_key_fill"
BEFORE INSERT ON "projects"
FOR EACH ROW
EXECUTE FUNCTION "projects_key_fill"();
--> statement-breakpoint
-- Written by hand (KAN-122): every new project gets the four base task
-- statuses with positions 1024, 2048, 3072 and 4096, also when an API version
-- without tasks creates it. task-statuses.ts keeps the same list for tests.
CREATE FUNCTION "projects_default_task_statuses"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "task_statuses" ("project_id", "name", "position")
  VALUES
    (NEW."id", 'Нужно сделать', 1024),
    (NEW."id", 'В работе', 2048),
    (NEW."id", 'На проверке', 3072),
    (NEW."id", 'Готово', 4096);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "projects_default_task_statuses"
AFTER INSERT ON "projects"
FOR EACH ROW
EXECUTE FUNCTION "projects_default_task_statuses"();
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_key_unique" UNIQUE("workspace_id","key");--> statement-breakpoint
-- Written by hand, not by db:generate (KAN-122): existing projects get a
-- deterministic key before it becomes NOT NULL. Each workspace is independent;
-- projects are processed by (created_at, id). The unique constraint above is
-- available while probing, and the next suffix is cached per (workspace_id,
-- base) so repeated names don't rescan from the start. The final EXISTS check
-- still guards a key produced by another base after truncation.
DO $$
DECLARE
  p record;
  base text;
  candidate text;
  suffix integer;
  suffix_cache jsonb := '{}'::jsonb;
  cache_key text;
BEGIN
  FOR p IN
    SELECT id, workspace_id, name
    FROM projects
    WHERE key IS NULL
    ORDER BY created_at, id
  LOOP
    base := project_key_base(p.name);
    cache_key := p.workspace_id::text || ':' || base;
    IF suffix_cache ? cache_key THEN
      suffix := (suffix_cache ->> cache_key)::integer;
    ELSIF char_length(base) < 2 THEN
      suffix := 1;
    ELSE
      suffix := 2;
    END IF;
    candidate := base;
    WHILE char_length(candidate) < 2
      OR EXISTS (
        SELECT 1 FROM projects q
        WHERE q.workspace_id = p.workspace_id AND q.key = candidate
      )
    LOOP
      IF char_length(suffix::text) >= 10 THEN
        -- Practically unreachable (a billion keys in one workspace); keep
        -- the key valid and keep probing so it stays unique.
        candidate := 'P' || left(suffix::text, 9);
      ELSE
        candidate := left(base, 10 - char_length(suffix::text)) || suffix::text;
      END IF;
      suffix := suffix + 1;
    END LOOP;
    suffix_cache := jsonb_set(
      suffix_cache,
      ARRAY[cache_key],
      to_jsonb(suffix),
      true
    );
    UPDATE projects SET key = candidate WHERE id = p.id;
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "next_task_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_kind_unique" UNIQUE("id","kind");--> statement-breakpoint
CREATE INDEX "task_checklist_items_task_id_idx" ON "task_checklist_items" ("task_id","position","id");--> statement-breakpoint
CREATE INDEX "task_history_task_created_id_idx" ON "task_history" ("task_id","created_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_statuses_project_name_unique" ON "task_statuses" ("project_id",lower("name"));--> statement-breakpoint
CREATE INDEX "tasks_project_status_position_idx" ON "tasks" ("project_id","status_id","position","id");--> statement-breakpoint
CREATE INDEX "tasks_source_conversation_message_idx" ON "tasks" ("source_conversation_id","source_message_id");--> statement-breakpoint
ALTER TABLE "task_checklist_items" ADD CONSTRAINT "task_checklist_items_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_history" ADD CONSTRAINT "task_history_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "task_history" ADD CONSTRAINT "task_history_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "task_statuses" ADD CONSTRAINT "task_statuses_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_status_fk" FOREIGN KEY ("status_id","project_id") REFERENCES "task_statuses"("id","project_id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_author_id_fk" FOREIGN KEY ("author_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assignee_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_conversation_fk" FOREIGN KEY ("source_conversation_id","source_conversation_kind") REFERENCES "conversations"("id","kind");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_message_fk" FOREIGN KEY ("source_conversation_id","source_message_id") REFERENCES "messages"("conversation_id","id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_key_format" CHECK ("key" ~ '^[A-Z][A-Z0-9]{1,9}$');
--> statement-breakpoint
-- Written by hand (KAN-122): every existing project gets the four base task
-- statuses with positions 1024, 2048, 3072 and 4096. New projects get them
-- from the projects_default_task_statuses trigger; the anti-join skips any
-- project that already has statuses.
INSERT INTO "task_statuses" ("project_id", "name", "position")
SELECT p."id", defaults."name", defaults."position"
FROM "projects" p
CROSS JOIN (
  VALUES
    ('Нужно сделать', 1024::bigint),
    ('В работе', 2048::bigint),
    ('На проверке', 3072::bigint),
    ('Готово', 4096::bigint)
) AS defaults("name", "position")
WHERE NOT EXISTS (
  SELECT 1 FROM "task_statuses" s WHERE s."project_id" = p."id"
);
