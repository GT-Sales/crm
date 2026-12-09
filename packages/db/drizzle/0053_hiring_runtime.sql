-- Hand-written companion to 0052_hiring (AGENTS.md rule 3): FORCE RLS and the
-- runtime grants on the three hiring tables. backup_reader needs no grant
-- here: 0007's default privileges make every new app table readable, and the
-- read policies come from schema.ts in 0052. Every statement is safe to run
-- twice.
--
-- A job post is never deleted (closed instead), so it has no DELETE. An
-- application has DELETE only so the data-retention task can erase a draft
-- nobody finished (`eraseAbandonedDrafts`, apps/backend/src/hiring/store.ts);
-- a submitted one is kept (owner decision, 9 Dec 2026). A note is written once.

ALTER TABLE "app"."job_postings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app"."job_applications" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app"."job_application_notes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."job_postings" TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "app"."job_applications" TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "app"."job_application_notes" TO app_runtime;
