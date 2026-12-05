-- =========================================================================
-- 0059 — Role permission limits: the owner's Hidden / View settings
-- =========================================================================
--
-- Registered in drizzle/meta/_journal.json after 0058. Apply through
-- `npm run migrate` (or `npm run migrate:prod`), one environment at a time,
-- BEFORE deploying the code that reads this table.
--
-- academy_role_permission_limits
--   One row per (academy, role, permission row) the academy owner has
--   limited on Settings > Permissions. level 'hidden' removes that access,
--   'view' makes it read-only. No row = the role's built-in access.
--
-- Additive only: one new table, nothing existing is changed.
--
-- Rollback (manual): DROP TABLE academy_role_permission_limits;
-- =========================================================================

CREATE TABLE "academy_role_permission_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"academy_id" uuid NOT NULL,
	"role" "academy_role" NOT NULL,
	"action" text NOT NULL,
	"level" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "academy_role_permission_limits_level_valid" CHECK ("academy_role_permission_limits"."level" IN ('hidden', 'view'))
);
--> statement-breakpoint
ALTER TABLE "academy_role_permission_limits" ADD CONSTRAINT "academy_role_permission_limits_academy_id_academies_id_fk" FOREIGN KEY ("academy_id") REFERENCES "public"."academies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academy_role_permission_limits" ADD CONSTRAINT "academy_role_permission_limits_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "academy_role_permission_limits_unique" ON "academy_role_permission_limits" USING btree ("academy_id","role","action");
