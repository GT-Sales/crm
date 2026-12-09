CREATE TABLE "app"."job_application_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_application_notes_body_check" CHECK (length("app"."job_application_notes"."body") between 1 and 4000)
);
--> statement-breakpoint
ALTER TABLE "app"."job_application_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."job_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"job_posting_id" uuid,
	"job_title" text NOT NULL,
	"screening_question" text,
	"voice_note" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"stage" text DEFAULT 'new' NOT NULL,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"email_normalized" text NOT NULL,
	"phone" text NOT NULL,
	"answers" jsonb NOT NULL,
	"consent_version" text NOT NULL,
	"grant_hash" text,
	"grant_expires_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_applications_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "job_applications_status_check" CHECK ("app"."job_applications"."status" in ('draft', 'submitted')),
	CONSTRAINT "job_applications_stage_check" CHECK ("app"."job_applications"."stage" in ('new', 'shortlisted', 'hired', 'rejected')),
	CONSTRAINT "job_applications_voice_note_check" CHECK ("app"."job_applications"."voice_note" in ('required', 'optional', 'off')),
	CONSTRAINT "job_applications_submitted_check" CHECK (("app"."job_applications"."status" = 'submitted') = ("app"."job_applications"."submitted_at" is not null)),
	CONSTRAINT "job_applications_answers_check" CHECK (jsonb_typeof("app"."job_applications"."answers") = 'object'),
	CONSTRAINT "job_applications_contact_check" CHECK (length("app"."job_applications"."full_name") between 1 and 120 and length("app"."job_applications"."email") between 3 and 254 and length("app"."job_applications"."phone") between 7 and 32)
);
--> statement-breakpoint
ALTER TABLE "app"."job_applications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."job_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"key_details" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"closing" text DEFAULT '' NOT NULL,
	"voice_note" text DEFAULT 'off' NOT NULL,
	"voice_guidelines_url" text,
	"screening_question" text,
	"employment_type" text NOT NULL,
	"work_mode" text NOT NULL,
	"locality" text NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"country" text NOT NULL,
	"salary" jsonb,
	"position" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"opened_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_postings_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "job_postings_workspace_slug_unique" UNIQUE("workspace_id","slug"),
	CONSTRAINT "job_postings_status_check" CHECK ("app"."job_postings"."status" in ('draft', 'open', 'closed')),
	CONSTRAINT "job_postings_slug_check" CHECK ("app"."job_postings"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length("app"."job_postings"."slug") between 2 and 80),
	CONSTRAINT "job_postings_title_check" CHECK (length(btrim("app"."job_postings"."title")) between 2 and 120),
	CONSTRAINT "job_postings_voice_note_check" CHECK ("app"."job_postings"."voice_note" in ('required', 'optional', 'off')),
	CONSTRAINT "job_postings_employment_type_check" CHECK ("app"."job_postings"."employment_type" in ('full_time', 'part_time', 'contract', 'temporary', 'internship')),
	CONSTRAINT "job_postings_work_mode_check" CHECK ("app"."job_postings"."work_mode" in ('on_site', 'remote', 'hybrid')),
	CONSTRAINT "job_postings_country_check" CHECK ("app"."job_postings"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "job_postings_blocks_check" CHECK (jsonb_typeof("app"."job_postings"."key_details") = 'array' and jsonb_typeof("app"."job_postings"."sections") = 'array'),
	CONSTRAINT "job_postings_salary_check" CHECK ("app"."job_postings"."salary" is null or jsonb_typeof("app"."job_postings"."salary") = 'object'),
	CONSTRAINT "job_postings_opened_check" CHECK (("app"."job_postings"."status" <> 'open' or "app"."job_postings"."opened_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "app"."job_postings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."email_template_versions" DROP CONSTRAINT "email_template_versions_key_check";--> statement-breakpoint
ALTER TABLE "app"."email_templates" DROP CONSTRAINT "email_templates_key_check";--> statement-breakpoint
ALTER TABLE "app"."files" DROP CONSTRAINT "files_record_type_check";--> statement-breakpoint
ALTER TABLE "app"."files" DROP CONSTRAINT "files_content_type_check";--> statement-breakpoint
ALTER TABLE "app"."job_application_notes" ADD CONSTRAINT "job_application_notes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_application_notes" ADD CONSTRAINT "job_application_notes_workspace_application_fk" FOREIGN KEY ("workspace_id","application_id") REFERENCES "app"."job_applications"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_applications" ADD CONSTRAINT "job_applications_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_applications" ADD CONSTRAINT "job_applications_workspace_job_fk" FOREIGN KEY ("workspace_id","job_posting_id") REFERENCES "app"."job_postings"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_postings" ADD CONSTRAINT "job_postings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_application_notes_workspace_application_idx" ON "app"."job_application_notes" USING btree ("workspace_id","application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_applications_grant_hash_unique" ON "app"."job_applications" USING btree ("grant_hash") WHERE "app"."job_applications"."grant_hash" is not null;--> statement-breakpoint
CREATE INDEX "job_applications_workspace_status_submitted_idx" ON "app"."job_applications" USING btree ("workspace_id","status","submitted_at");--> statement-breakpoint
CREATE INDEX "job_applications_workspace_email_idx" ON "app"."job_applications" USING btree ("workspace_id","email_normalized");--> statement-breakpoint
CREATE INDEX "job_applications_workspace_job_idx" ON "app"."job_applications" USING btree ("workspace_id","job_posting_id");--> statement-breakpoint
CREATE INDEX "job_postings_workspace_status_position_idx" ON "app"."job_postings" USING btree ("workspace_id","status","position");--> statement-breakpoint
ALTER TABLE "app"."email_template_versions" ADD CONSTRAINT "email_template_versions_key_check" CHECK ("app"."email_template_versions"."key" in ('tracking_code', 'order_received', 'information_needed', 'dispatched', 'activated', 'cancelled', 'sim_number_ready', 'change_approved', 'change_rejected', 'application_received') or "app"."email_template_versions"."key" ~ '^tpl_[a-z0-9]{16}$');--> statement-breakpoint
ALTER TABLE "app"."email_templates" ADD CONSTRAINT "email_templates_key_check" CHECK ("app"."email_templates"."key" in ('tracking_code', 'order_received', 'information_needed', 'dispatched', 'activated', 'cancelled', 'sim_number_ready', 'change_approved', 'change_rejected', 'application_received') or "app"."email_templates"."key" ~ '^tpl_[a-z0-9]{16}$');--> statement-breakpoint
ALTER TABLE "app"."files" ADD CONSTRAINT "files_record_type_check" CHECK ("app"."files"."record_type" in ('lead', 'order', 'job_application'));--> statement-breakpoint
ALTER TABLE "app"."files" ADD CONSTRAINT "files_content_type_check" CHECK ("app"."files"."declared_content_type" in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
          or ("app"."files"."record_type" = 'job_application' and "app"."files"."declared_content_type" in (
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg')));--> statement-breakpoint
CREATE POLICY "job_application_notes_tenant_policy" ON "app"."job_application_notes" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."job_application_notes"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."job_application_notes"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "job_application_notes_backup_reader_read" ON "app"."job_application_notes" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "job_applications_tenant_policy" ON "app"."job_applications" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."job_applications"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."job_applications"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "job_applications_backup_reader_read" ON "app"."job_applications" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "job_postings_tenant_policy" ON "app"."job_postings" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."job_postings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."job_postings"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "job_postings_backup_reader_read" ON "app"."job_postings" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);