-- A tag may start a campaign beside another one (29 Dec 2026). Apply AFTER the
-- backend that uses 0081 is live: the one before it names the dropped index in
-- its `on conflict`, and would fail to start any campaign without it.
DROP INDEX "app"."campaign_leads_one_at_a_time";--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_leads_once_per_campaign" ON "app"."campaign_leads" USING btree ("workspace_id","automation_id","lead_id") WHERE "app"."campaign_leads"."status" in ('scheduled', 'active');