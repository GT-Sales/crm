CREATE TABLE "app"."workspace_branding" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"accent_color" text,
	"logo_data" text,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_branding_accent_color_check" CHECK ("app"."workspace_branding"."accent_color" is null or "app"."workspace_branding"."accent_color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "workspace_branding_logo_data_check" CHECK ("app"."workspace_branding"."logo_data" is null or (char_length("app"."workspace_branding"."logo_data") <= 100000 and "app"."workspace_branding"."logo_data" ~ '^data:image/(png|jpeg|webp)\u003bbase64,[A-Za-z0-9+/]+={0,2}$'))
);
--> statement-breakpoint
ALTER TABLE "app"."workspace_branding" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."workspace_branding" ADD CONSTRAINT "workspace_branding_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "workspace_branding_tenant_policy" ON "app"."workspace_branding" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."workspace_branding"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."workspace_branding"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "workspace_branding_backup_reader_read" ON "app"."workspace_branding" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);