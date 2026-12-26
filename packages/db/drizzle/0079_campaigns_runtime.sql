-- Campaigns (26 Dec 2026): the runtime reads and writes who is in a campaign
-- and each site's sending rules through their tenant policies. No delete
-- grant: a lead that leaves a campaign keeps its history. Safe to run twice.
ALTER TABLE "app"."campaign_leads" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app"."campaign_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."campaign_leads" TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."campaign_settings" TO app_runtime;
