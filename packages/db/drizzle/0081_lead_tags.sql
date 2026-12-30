-- Tags on leads (29 Dec 2026): additive, so the running backend keeps working.
-- Apply before the backend that uses it: every lead read names the column.
ALTER TABLE "app"."automation_runs" DROP CONSTRAINT "automation_runs_trigger_kind_check";--> statement-breakpoint
ALTER TABLE "app"."leads" ADD COLUMN "tags" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."automation_runs" ADD CONSTRAINT "automation_runs_trigger_kind_check" CHECK ("app"."automation_runs"."trigger_kind" is null or "app"."automation_runs"."trigger_kind" in ('lead_submitted', 'stage_entered', 'time_in_stage', 'task_overdue', 'after_submitted', 'campaign_picked', 'property_changed', 'date_near', 'customer_replied', 'tag_added'));