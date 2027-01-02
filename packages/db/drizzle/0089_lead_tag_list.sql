CREATE TABLE "app"."lead_tags" (
	"workspace_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_tags_workspace_id_key_pk" PRIMARY KEY("workspace_id","key"),
	CONSTRAINT "lead_tags_name_check" CHECK (char_length("app"."lead_tags"."name") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "app"."lead_tags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."lead_tags" ADD CONSTRAINT "lead_tags_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "lead_tags_tenant_policy" ON "app"."lead_tags" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."lead_tags"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."lead_tags"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "lead_tags_backup_reader_read" ON "app"."lead_tags" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);