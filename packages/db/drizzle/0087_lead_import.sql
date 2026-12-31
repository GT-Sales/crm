CREATE TABLE "app"."lead_import_batches" (
	"id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"assigned_actor_id" uuid,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"total" integer NOT NULL,
	"unique_count" integer NOT NULL,
	"duplicate_existing" integer NOT NULL,
	"duplicate_in_file" integer NOT NULL,
	"invalid" integer NOT NULL,
	"imported" integer DEFAULT 0 NOT NULL,
	"processed" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_import_batches_workspace_id_id_pk" PRIMARY KEY("workspace_id","id"),
	CONSTRAINT "lead_import_batches_counts_check" CHECK (
        "app"."lead_import_batches"."total" between 1 and 10000
        and "app"."lead_import_batches"."unique_count" >= 0 and "app"."lead_import_batches"."duplicate_existing" >= 0 and "app"."lead_import_batches"."duplicate_in_file" >= 0
        and "app"."lead_import_batches"."invalid" >= 0
        and "app"."lead_import_batches"."unique_count" + "app"."lead_import_batches"."duplicate_existing" + "app"."lead_import_batches"."duplicate_in_file" + "app"."lead_import_batches"."invalid" = "app"."lead_import_batches"."total"
        and "app"."lead_import_batches"."imported" between 0 and "app"."lead_import_batches"."unique_count"
        and "app"."lead_import_batches"."processed" = "app"."lead_import_batches"."total" - "app"."lead_import_batches"."unique_count" + "app"."lead_import_batches"."imported"
      )
);
--> statement-breakpoint
ALTER TABLE "app"."lead_import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."lead_import_rows" (
	"workspace_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"status" text NOT NULL,
	"messages" text[] NOT NULL,
	"pending_lead" jsonb,
	CONSTRAINT "lead_import_rows_workspace_id_batch_id_row_number_pk" PRIMARY KEY("workspace_id","batch_id","row_number"),
	CONSTRAINT "lead_import_rows_status_check" CHECK (
        "app"."lead_import_rows"."status" in ('unique','duplicate_existing','duplicate_in_file','invalid')
        and ("app"."lead_import_rows"."status" = 'unique' or "app"."lead_import_rows"."pending_lead" is null)
      )
);
--> statement-breakpoint
ALTER TABLE "app"."lead_import_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."lead_import_batches" ADD CONSTRAINT "lead_import_batches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."lead_import_rows" ADD CONSTRAINT "lead_import_rows_batch_fk" FOREIGN KEY ("workspace_id","batch_id") REFERENCES "app"."lead_import_batches"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_import_batches_workspace_created_idx" ON "app"."lead_import_batches" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_import_rows_pending_idx" ON "app"."lead_import_rows" USING btree ("workspace_id","batch_id","row_number") WHERE "app"."lead_import_rows"."pending_lead" is not null;--> statement-breakpoint
CREATE POLICY "lead_import_batches_tenant_policy" ON "app"."lead_import_batches" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."lead_import_batches"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."lead_import_batches"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "lead_import_batches_backup_reader_read" ON "app"."lead_import_batches" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "lead_import_rows_tenant_policy" ON "app"."lead_import_rows" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."lead_import_rows"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."lead_import_rows"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "lead_import_rows_backup_reader_read" ON "app"."lead_import_rows" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);