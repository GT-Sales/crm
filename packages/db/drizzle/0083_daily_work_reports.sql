CREATE TABLE "app"."staff_work_report_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"challenges" text NOT NULL,
	"next_steps" text NOT NULL,
	CONSTRAINT "staff_work_report_drafts_workspace_session_unique" UNIQUE("workspace_id","session_id"),
	CONSTRAINT "staff_work_report_drafts_note_length_check" CHECK (char_length("app"."staff_work_report_drafts"."challenges") <= 2000 and char_length("app"."staff_work_report_drafts"."next_steps") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "app"."staff_work_report_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."staff_work_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"day" date NOT NULL,
	"checked_in_at" timestamp (3) with time zone NOT NULL,
	"checked_out_at" timestamp (3) with time zone,
	"challenges" text,
	"next_steps" text,
	"summary" jsonb,
	"activity" jsonb,
	CONSTRAINT "staff_work_sessions_workspace_id_actor_unique" UNIQUE("workspace_id","id","actor_id"),
	CONSTRAINT "staff_work_sessions_day_check" CHECK ("app"."staff_work_sessions"."day" = ("app"."staff_work_sessions"."checked_in_at" at time zone 'America/Toronto')::date),
	CONSTRAINT "staff_work_sessions_checkout_check" CHECK (
          ("app"."staff_work_sessions"."checked_out_at" is null and "app"."staff_work_sessions"."challenges" is null and "app"."staff_work_sessions"."next_steps" is null
            and "app"."staff_work_sessions"."summary" is null and "app"."staff_work_sessions"."activity" is null)
          or ("app"."staff_work_sessions"."checked_out_at" is not null and "app"."staff_work_sessions"."checked_out_at" >= "app"."staff_work_sessions"."checked_in_at"
            and "app"."staff_work_sessions"."challenges" is not null and char_length("app"."staff_work_sessions"."challenges") <= 2000
            and "app"."staff_work_sessions"."next_steps" is not null and char_length("app"."staff_work_sessions"."next_steps") <= 2000
            and "app"."staff_work_sessions"."summary" is not null and jsonb_typeof("app"."staff_work_sessions"."summary") = 'object'
            and "app"."staff_work_sessions"."activity" is not null and jsonb_typeof("app"."staff_work_sessions"."activity") = 'array'))
);
--> statement-breakpoint
ALTER TABLE "app"."staff_work_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."staff_work_report_drafts" ADD CONSTRAINT "staff_work_report_drafts_workspace_session_actor_fk" FOREIGN KEY ("workspace_id","session_id","actor_id") REFERENCES "app"."staff_work_sessions"("workspace_id","id","actor_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."staff_work_sessions" ADD CONSTRAINT "staff_work_sessions_workspace_actor_fk" FOREIGN KEY ("workspace_id","actor_id") REFERENCES "app"."memberships"("workspace_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_work_sessions_one_open_idx" ON "app"."staff_work_sessions" USING btree ("workspace_id","actor_id") WHERE "app"."staff_work_sessions"."checked_out_at" is null;--> statement-breakpoint
CREATE INDEX "staff_work_sessions_workspace_day_idx" ON "app"."staff_work_sessions" USING btree ("workspace_id","day","actor_id");--> statement-breakpoint
CREATE INDEX "staff_work_sessions_workspace_actor_day_idx" ON "app"."staff_work_sessions" USING btree ("workspace_id","actor_id","day");--> statement-breakpoint
CREATE INDEX "audit_events_daily_report_idx" ON "app"."audit_events" USING btree ("workspace_id","actor_id","created_at") WHERE "app"."audit_events"."actor_label" = 'staff actor' and "app"."audit_events"."action" in ('lead.created', 'lead.task_created', 'lead.task_updated');--> statement-breakpoint
CREATE INDEX "lead_activities_workspace_actor_created_idx" ON "app"."lead_activities" USING btree ("workspace_id","actor_id","created_at");--> statement-breakpoint
CREATE POLICY "staff_work_report_drafts_actor_policy" ON "app"."staff_work_report_drafts" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."staff_work_report_drafts"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and "app"."staff_work_report_drafts"."actor_id" = nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid) WITH CHECK ("app"."staff_work_report_drafts"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and "app"."staff_work_report_drafts"."actor_id" = nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid);--> statement-breakpoint
CREATE POLICY "staff_work_report_drafts_backup_reader_read" ON "app"."staff_work_report_drafts" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "staff_work_sessions_read" ON "app"."staff_work_sessions" AS PERMISSIVE FOR SELECT TO "app_runtime" USING ("app"."staff_work_sessions"."workspace_id" = nullif((select current_setting('app.workspace_id', true)), '')::uuid and ("app"."staff_work_sessions"."actor_id" = nullif((select current_setting('app.actor_id', true)), '')::uuid or exists (
            select 1 from app.memberships m
            join app.membership_roles mr on mr.workspace_id = m.workspace_id and mr.membership_id = m.id
            join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
            where m.workspace_id = "app"."staff_work_sessions"."workspace_id" and m.user_id = nullif((select current_setting('app.actor_id', true)), '')::uuid
              and m.membership_type = 'staff' and m.status = 'active' and r.name = 'owner'
          )));--> statement-breakpoint
CREATE POLICY "staff_work_sessions_insert" ON "app"."staff_work_sessions" AS PERMISSIVE FOR INSERT TO "app_runtime" WITH CHECK ("app"."staff_work_sessions"."workspace_id" = nullif((select current_setting('app.workspace_id', true)), '')::uuid and "app"."staff_work_sessions"."actor_id" = nullif((select current_setting('app.actor_id', true)), '')::uuid and "app"."staff_work_sessions"."checked_out_at" is null);--> statement-breakpoint
CREATE POLICY "staff_work_sessions_checkout" ON "app"."staff_work_sessions" AS PERMISSIVE FOR UPDATE TO "app_runtime" USING ("app"."staff_work_sessions"."workspace_id" = nullif((select current_setting('app.workspace_id', true)), '')::uuid and "app"."staff_work_sessions"."actor_id" = nullif((select current_setting('app.actor_id', true)), '')::uuid and "app"."staff_work_sessions"."checked_out_at" is null) WITH CHECK ("app"."staff_work_sessions"."workspace_id" = nullif((select current_setting('app.workspace_id', true)), '')::uuid and "app"."staff_work_sessions"."actor_id" = nullif((select current_setting('app.actor_id', true)), '')::uuid and "app"."staff_work_sessions"."checked_out_at" is not null);--> statement-breakpoint
CREATE POLICY "staff_work_sessions_backup_reader_read" ON "app"."staff_work_sessions" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);