CREATE TABLE "app"."app_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"secret_hash" text NOT NULL,
	"permissions" text[] NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "app_keys_secret_hash_unique" UNIQUE("secret_hash"),
	CONSTRAINT "app_keys_name_check" CHECK (char_length("app"."app_keys"."name") between 1 and 80),
	CONSTRAINT "app_keys_secret_hash_check" CHECK ("app"."app_keys"."secret_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "app_keys_permissions_check" CHECK (cardinality("app"."app_keys"."permissions") > 0 and "app"."app_keys"."permissions" <@ array['leads:read', 'leads:write', 'notes:write', 'tasks:write', 'emails:send']::text[])
);
--> statement-breakpoint
ALTER TABLE "app"."app_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."app_subscriptions" (
	"connection_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"events" text[] NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_subscriptions_events_check" CHECK ("app"."app_subscriptions"."events" <@ array['lead.created', 'lead.status_changed', 'lead.updated', 'lead.replied', 'lead.unsubscribed']::text[])
);
--> statement-breakpoint
ALTER TABLE "app"."app_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "app"."app_keys" ADD CONSTRAINT "app_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."app_subscriptions" ADD CONSTRAINT "app_subscriptions_connection_id_automation_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "app"."automation_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."app_subscriptions" ADD CONSTRAINT "app_subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "app"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_keys_workspace_idx" ON "app"."app_keys" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "app_subscriptions_workspace_idx" ON "app"."app_subscriptions" USING btree ("workspace_id");--> statement-breakpoint
CREATE POLICY "app_keys_tenant_policy" ON "app"."app_keys" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."app_keys"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."app_keys"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "app_keys_backup_reader_read" ON "app"."app_keys" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "app_subscriptions_tenant_policy" ON "app"."app_subscriptions" AS PERMISSIVE FOR ALL TO "app_runtime" USING ("app"."app_subscriptions"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null) WITH CHECK ("app"."app_subscriptions"."workspace_id" = nullif(
      (select current_setting('app.workspace_id', true)),
      ''
    )::uuid and nullif(
      (select current_setting('app.actor_id', true)),
      ''
    )::uuid is not null);--> statement-breakpoint
CREATE POLICY "app_subscriptions_backup_reader_read" ON "app"."app_subscriptions" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);