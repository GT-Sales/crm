CREATE TABLE "app"."staff_sign_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_sign_ins_session_id_unique" UNIQUE("session_id")
);
--> statement-breakpoint
ALTER TABLE "app"."staff_sign_ins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "staff_sign_ins_created_idx" ON "app"."staff_sign_ins" USING btree ("created_at","id");--> statement-breakpoint
CREATE POLICY "staff_sign_ins_backup_reader_read" ON "app"."staff_sign_ins" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);