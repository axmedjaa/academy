-- =========================================================================
-- 0058 — Resources: PDF documents for students, parents and staff
-- =========================================================================
--
-- Registered in drizzle/meta/_journal.json after 0057. Apply through
-- `npm run migrate` (or `npm run migrate:prod`), one environment at a time,
-- BEFORE deploying the code that reads this table.
--
-- resources
--   One row per uploaded PDF. The file itself is in private object storage
--   under `file_key`; only the key is stored here.
--   visibility 'public' (anyone with the link) or 'staff'; staff documents
--   also say which staff (`staff_audience`).
--   program_id NULL means "General". Deleting a program keeps its documents
--   and makes them General.
--
-- Additive only: one new table, nothing existing is changed.
--
-- Rollback (manual): DROP TABLE resources;
-- =========================================================================

CREATE TABLE "resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academy_id" uuid NOT NULL,
	"program_id" uuid,
	"name" text NOT NULL,
	"visibility" text NOT NULL,
	"staff_audience" text,
	"file_key" text NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"page_count" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resources_visibility_valid" CHECK (("resources"."visibility" = 'public' AND "resources"."staff_audience" IS NULL) OR ("resources"."visibility" = 'staff' AND "resources"."staff_audience" IS NOT NULL AND "resources"."staff_audience" IN ('all', 'trainers', 'managers'))),
	CONSTRAINT "resources_file_size_positive" CHECK ("resources"."file_size_bytes" > 0),
	CONSTRAINT "resources_page_count_positive" CHECK ("resources"."page_count" IS NULL OR "resources"."page_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_academy_id_academies_id_fk" FOREIGN KEY ("academy_id") REFERENCES "public"."academies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "resources_file_key_unique" ON "resources" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "resources_academy_created_idx" ON "resources" USING btree ("academy_id","created_at");--> statement-breakpoint
CREATE INDEX "resources_program_id_idx" ON "resources" USING btree ("program_id");
