CREATE TABLE "app"."automation_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"format" text NOT NULL,
	"url" text NOT NULL,
	"auth" text NOT NULL,
	"header_name" text,
	"sealed_secret" text,
	"last_sent_at" timestamp with time zone,
	"last_error_code" text,
	"last_error_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "automation_connections_name_check" CHECK (char_length("app"."automation_connections"."name") between 1 and 80),
	CONSTRAINT "automation_connections_format_check" CHECK ("app"."automation_connections"."format" in ('json', 'claude_routine')),
	CONSTRAINT "automation_connections_url_check" CHECK (char_length("app"."automation_connections"."url") <= 2000 and "app"."automation_connections"."url" ~ '^https://'),
	CONSTRAINT "automation_connections_auth_check" CHECK ("app"."automation_connections"."auth" in ('none', 'bearer', 'header')),
	CONSTRAINT "automation_connections_header_name_check" CHECK (("app"."automation_connections"."auth" = 'header') = ("app"."automation_connections"."header_name" is not null) and ("app"."automation_connections"."header_name" is null or "app"."automation_connections"."header_name" ~ '^[A-Za-z0-9-]{1,64}$')),
	CONSTRAINT "automation_connections_sealed_secret_check" CHECK (("app"."automation_connections"."sealed_secret" is not null) = ("app"."automation_connections"."auth" <> 'none' and "app"."automation_connections"."archived_at" is null) and ("app"."automation_connections"."sealed_secret" is null or char_length("app"."automation_connections"."sealed_secret") <= 4000)),
	CONSTRAINT "automation_connections_last_error_check" CHECK (("app"."automation_connections"."last_error_code" is null) = ("app"."automation_connections"."last_error_at" is null) and ("app"."automation_connections"."last_error_code" is null or "app"."automation_connections"."last_error_code" ~ '^[a-z0-9_]{1,64}$'))
);
--> statement-breakpoint
ALTER TABLE "app"."automation_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."automation_step_runs" DROP CONSTRAINT "automation_step_runs_step_kind_check";--> statement-breakpoint
ALTER TABLE "app"."automation_connections" ADD CONSTRAINT "automation_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "automation_connections_workspace_idx" ON "app"."automation_connections" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "app"."automation_step_runs" ADD CONSTRAINT "automation_step_runs_step_kind_check" CHECK ("app"."automation_step_runs"."step_kind" in ('send_email', 'create_task', 'assign_lead', 'update_lead', 'notify_staff', 'send_data', 'if_else', 'wait'));--> statement-breakpoint
CREATE POLICY "automation_connections_tenant_policy" ON "app"."automation_connections" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."automation_connections"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."automation_connections"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "automation_connections_backup_reader_read" ON "app"."automation_connections" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);