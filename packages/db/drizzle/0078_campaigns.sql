CREATE TABLE "app"."campaign_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"automation_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"run_id" uuid,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"emails_sent" integer DEFAULT 0 NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "campaign_leads_status_check" CHECK ("app"."campaign_leads"."status" in ('scheduled', 'active', 'finished', 'stopped')),
	CONSTRAINT "campaign_leads_source_check" CHECK ("app"."campaign_leads"."source" in ('staff', 'bulk', 'auto', 'flow')),
	CONSTRAINT "campaign_leads_reason_check" CHECK ("app"."campaign_leads"."reason" is null or "app"."campaign_leads"."reason" ~ '^[a-z][a-z0-9_]{0,63}$'),
	CONSTRAINT "campaign_leads_emails_check" CHECK ("app"."campaign_leads"."emails_sent" >= 0),
	CONSTRAINT "campaign_leads_ended_check" CHECK (("app"."campaign_leads"."status" in ('finished', 'stopped')) = ("app"."campaign_leads"."ended_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "app"."campaign_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."campaign_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"time_zone" text NOT NULL,
	"send_from_hour" integer NOT NULL,
	"send_until_hour" integer NOT NULL,
	"max_emails_per_day" integer NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaign_settings_time_zone_check" CHECK (char_length("app"."campaign_settings"."time_zone") <= 60),
	CONSTRAINT "campaign_settings_hours_check" CHECK ("app"."campaign_settings"."send_from_hour" between 0 and 23 and "app"."campaign_settings"."send_until_hour" between 1 and 24 and "app"."campaign_settings"."send_from_hour" < "app"."campaign_settings"."send_until_hour"),
	CONSTRAINT "campaign_settings_max_check" CHECK ("app"."campaign_settings"."max_emails_per_day" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "app"."campaign_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."automation_runs" DROP CONSTRAINT "automation_runs_trigger_kind_check";--> statement-breakpoint
ALTER TABLE "app"."automation_step_runs" DROP CONSTRAINT "automation_step_runs_step_kind_check";--> statement-breakpoint
ALTER TABLE "app"."automation_timers" DROP CONSTRAINT "automation_timers_trigger_kind_check";--> statement-breakpoint
ALTER TABLE "app"."campaign_leads" ADD CONSTRAINT "campaign_leads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."campaign_leads" ADD CONSTRAINT "campaign_leads_workspace_automation_fk" FOREIGN KEY ("workspace_id","automation_id") REFERENCES "app"."automations"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."campaign_leads" ADD CONSTRAINT "campaign_leads_workspace_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "app"."leads"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."campaign_settings" ADD CONSTRAINT "campaign_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_leads_one_at_a_time" ON "app"."campaign_leads" USING btree ("workspace_id","lead_id") WHERE "app"."campaign_leads"."status" in ('scheduled', 'active');--> statement-breakpoint
CREATE INDEX "campaign_leads_workspace_automation_created_idx" ON "app"."campaign_leads" USING btree ("workspace_id","automation_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campaign_leads_workspace_lead_created_idx" ON "app"."campaign_leads" USING btree ("workspace_id","lead_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "campaign_leads_run_idx" ON "app"."campaign_leads" USING btree ("workspace_id","run_id") WHERE "app"."campaign_leads"."run_id" is not null;--> statement-breakpoint
CREATE INDEX "campaign_leads_due_idx" ON "app"."campaign_leads" USING btree ("workspace_id","starts_at") WHERE "app"."campaign_leads"."status" = 'scheduled';--> statement-breakpoint
ALTER TABLE "app"."automation_runs" ADD CONSTRAINT "automation_runs_trigger_kind_check" CHECK ("app"."automation_runs"."trigger_kind" is null or "app"."automation_runs"."trigger_kind" in ('lead_submitted', 'stage_entered', 'time_in_stage', 'task_overdue', 'after_submitted', 'campaign_picked', 'property_changed', 'date_near', 'customer_replied'));--> statement-breakpoint
ALTER TABLE "app"."automation_step_runs" ADD CONSTRAINT "automation_step_runs_step_kind_check" CHECK ("app"."automation_step_runs"."step_kind" in ('send_email', 'create_task', 'assign_lead', 'update_lead', 'notify_staff', 'send_data', 'if_else', 'wait', 'write_email', 'wait_until', 'wait_for', 'move_campaign'));--> statement-breakpoint
ALTER TABLE "app"."automation_timers" ADD CONSTRAINT "automation_timers_trigger_kind_check" CHECK ("app"."automation_timers"."trigger_kind" in ('time_in_stage', 'task_overdue', 'after_submitted', 'date_near'));--> statement-breakpoint
CREATE POLICY "campaign_leads_tenant_policy" ON "app"."campaign_leads" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."campaign_leads"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."campaign_leads"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "campaign_leads_backup_reader_read" ON "app"."campaign_leads" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "campaign_settings_tenant_policy" ON "app"."campaign_settings" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."campaign_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."campaign_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "campaign_settings_backup_reader_read" ON "app"."campaign_settings" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);