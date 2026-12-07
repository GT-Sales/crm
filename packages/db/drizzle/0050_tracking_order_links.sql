CREATE TABLE "app"."tracking_order_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_opened_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "tracking_order_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "app"."tracking_order_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."tracking_order_links" ADD CONSTRAINT "tracking_order_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."tracking_order_links" ADD CONSTRAINT "tracking_order_links_workspace_lead_fk" FOREIGN KEY ("workspace_id","lead_id") REFERENCES "app"."leads"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tracking_order_links_workspace_lead_idx" ON "app"."tracking_order_links" USING btree ("workspace_id","lead_id");--> statement-breakpoint
CREATE POLICY "tracking_order_links_tenant_policy" ON "app"."tracking_order_links" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."tracking_order_links"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."tracking_order_links"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "tracking_order_links_backup_reader_read" ON "app"."tracking_order_links" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);