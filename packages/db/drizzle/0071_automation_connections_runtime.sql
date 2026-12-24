-- The apps automations send leads to (24 Dec 2026): the runtime reads and
-- saves a site's connections through its tenant policy. No delete grant: a
-- connection is archived, which empties its sealed key, so past automation
-- versions still name something that exists. backup_reader needs no grant
-- here: 0007's default privileges make every new app table readable, and its
-- read policy is in 0070. Safe to run twice.
ALTER TABLE "app"."automation_connections" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."automation_connections" TO app_runtime;
