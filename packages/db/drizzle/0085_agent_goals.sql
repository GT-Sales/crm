CREATE TABLE "app"."agent_commission_settings" (
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"model" text NOT NULL,
	"amount_minor" integer NOT NULL,
	CONSTRAINT "agent_commission_settings_workspace_actor_unique" UNIQUE("workspace_id","actor_id"),
	CONSTRAINT "agent_commission_settings_terms_check" CHECK ("app"."agent_commission_settings"."amount_minor" between 0 and 10000000 and "app"."agent_commission_settings"."model" in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus'))
);
--> statement-breakpoint
ALTER TABLE "app"."agent_commission_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."agent_conversions" (
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"lead_type" text NOT NULL,
	"stage" text NOT NULL,
	"actor_id" uuid,
	"converted_at" timestamp with time zone NOT NULL,
	"reversed_at" timestamp with time zone,
	CONSTRAINT "agent_conversions_workspace_lead_unique" UNIQUE("workspace_id","lead_id")
);
--> statement-breakpoint
ALTER TABLE "app"."agent_conversions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."agent_goals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"target" integer NOT NULL,
	"period" text NOT NULL,
	"start_day" date NOT NULL,
	"end_day" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"renew" boolean NOT NULL,
	"model" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_minor" bigint,
	CONSTRAINT "agent_goals_period_check" CHECK ("app"."agent_goals"."start_day" < "app"."agent_goals"."end_day" and "app"."agent_goals"."starts_at" < "app"."agent_goals"."ends_at" and "app"."agent_goals"."period" in ('daily', 'weekly', 'monthly', 'custom')),
	CONSTRAINT "agent_goals_terms_check" CHECK ("app"."agent_goals"."target" between 1 and 100000 and "app"."agent_goals"."amount_minor" between 0 and 10000000 and "app"."agent_goals"."model" in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus')),
	CONSTRAINT "agent_goals_payment_check" CHECK (("app"."agent_goals"."paid_at" is null and "app"."agent_goals"."paid_minor" is null) or ("app"."agent_goals"."paid_at" >= "app"."agent_goals"."ends_at" and "app"."agent_goals"."paid_minor" >= 0 and "app"."agent_goals"."paid_minor" is not null and "app"."agent_goals"."paid_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "app"."agent_goals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."agent_performance_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"stage_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_model" text DEFAULT 'per_conversion' NOT NULL,
	"default_amount_minor" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "agent_performance_settings_rules_check" CHECK (jsonb_typeof("app"."agent_performance_settings"."stage_rules") = 'object'),
	CONSTRAINT "agent_performance_settings_terms_check" CHECK ("app"."agent_performance_settings"."default_amount_minor" between 0 and 10000000 and "app"."agent_performance_settings"."default_model" in ('per_conversion', 'unlock_all', 'above_target', 'fixed_bonus'))
);
--> statement-breakpoint
ALTER TABLE "app"."agent_performance_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."agent_commission_settings" ADD CONSTRAINT "agent_commission_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_conversions" ADD CONSTRAINT "agent_conversions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_goals" ADD CONSTRAINT "agent_goals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_performance_settings" ADD CONSTRAINT "agent_performance_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_conversions_workspace_actor_time_idx" ON "app"."agent_conversions" USING btree ("workspace_id","actor_id","converted_at") WHERE "app"."agent_conversions"."reversed_at" is null;--> statement-breakpoint
CREATE INDEX "agent_conversions_workspace_time_idx" ON "app"."agent_conversions" USING btree ("workspace_id","converted_at") WHERE "app"."agent_conversions"."reversed_at" is null;--> statement-breakpoint
CREATE INDEX "agent_goals_workspace_actor_period_idx" ON "app"."agent_goals" USING btree ("workspace_id","actor_id","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "agent_goals_workspace_renew_idx" ON "app"."agent_goals" USING btree ("workspace_id","ends_at") WHERE "app"."agent_goals"."renew";--> statement-breakpoint
CREATE POLICY "agent_commission_settings_tenant_policy" ON "app"."agent_commission_settings" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."agent_commission_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."agent_commission_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "agent_commission_settings_backup_reader_read" ON "app"."agent_commission_settings" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "agent_conversions_tenant_policy" ON "app"."agent_conversions" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."agent_conversions"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."agent_conversions"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "agent_conversions_backup_reader_read" ON "app"."agent_conversions" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "agent_goals_tenant_policy" ON "app"."agent_goals" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."agent_goals"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."agent_goals"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "agent_goals_backup_reader_read" ON "app"."agent_goals" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "agent_performance_settings_tenant_policy" ON "app"."agent_performance_settings" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."agent_performance_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."agent_performance_settings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "agent_performance_settings_backup_reader_read" ON "app"."agent_performance_settings" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);