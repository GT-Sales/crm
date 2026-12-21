CREATE TABLE "app"."central_admin_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"workspace_id" uuid,
	"subject_actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "central_admin_audit_action_check" CHECK ("app"."central_admin_audit_events"."action" ~ '^[a-z]+([.][a-z]+){1,3}$' and length("app"."central_admin_audit_events"."action") <= 64),
	CONSTRAINT "central_admin_audit_outcome_check" CHECK ("app"."central_admin_audit_events"."outcome" in ('allowed', 'grant_missing', 'grant_revoked', 'site_denied', 'unavailable', 'applied')),
	CONSTRAINT "central_admin_audit_scope_check" CHECK (("app"."central_admin_audit_events"."workspace_id" is null or "app"."central_admin_audit_events"."outcome" = 'allowed')
          and (("app"."central_admin_audit_events"."subject_actor_id" is not null) = ("app"."central_admin_audit_events"."outcome" = 'applied')))
);
--> statement-breakpoint
ALTER TABLE "app"."central_admin_audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "app"."central_admin_grants" (
	"actor_id" uuid PRIMARY KEY NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "central_admin_grants_revocation_check" CHECK ("app"."central_admin_grants"."revoked_at" >= "app"."central_admin_grants"."granted_at")
);
--> statement-breakpoint
ALTER TABLE "app"."central_admin_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "central_admin_audit_request_idx" ON "app"."central_admin_audit_events" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "central_admin_audit_actor_created_idx" ON "app"."central_admin_audit_events" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE POLICY "central_admin_audit_events_backup_reader_read" ON "app"."central_admin_audit_events" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);--> statement-breakpoint
CREATE POLICY "central_admin_grants_backup_reader_read" ON "app"."central_admin_grants" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);