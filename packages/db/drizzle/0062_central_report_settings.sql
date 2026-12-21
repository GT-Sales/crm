CREATE TABLE "app"."central_report_settings" (
	"revision" integer PRIMARY KEY NOT NULL,
	"actor_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"days" integer NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "central_report_settings_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "central_report_days_check" CHECK ("app"."central_report_settings"."days" in (7,30,90)),
	CONSTRAINT "central_report_status_check" CHECK ("app"."central_report_settings"."status" in ('all','incomplete','submitted'))
);
--> statement-breakpoint
ALTER TABLE "app"."central_report_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "central_report_settings_backup_reader_read" ON "app"."central_report_settings" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);