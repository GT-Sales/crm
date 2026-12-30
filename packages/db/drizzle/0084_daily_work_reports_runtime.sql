ALTER TABLE app.staff_work_sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.staff_work_report_drafts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.staff_work_sessions, app.staff_work_report_drafts FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT ON app.staff_work_sessions TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (checked_out_at, challenges, next_steps, summary, activity)
  ON app.staff_work_sessions TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON app.staff_work_report_drafts TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (challenges, next_steps) ON app.staff_work_report_drafts TO app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.staff_work_sessions, app.staff_work_report_drafts TO backup_reader;
