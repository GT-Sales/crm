CREATE TABLE "app"."staff_photos" (
	"actor_id" uuid PRIMARY KEY NOT NULL,
	"photo_data" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_photos_photo_data_check" CHECK (char_length("app"."staff_photos"."photo_data") <= 40000 and "app"."staff_photos"."photo_data" ~ '^data:image/(png|jpeg|webp)\u003bbase64,[A-Za-z0-9+/]+={0,2}$')
);
--> statement-breakpoint
ALTER TABLE "app"."staff_photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "staff_photos_backup_reader_read" ON "app"."staff_photos" AS PERMISSIVE FOR SELECT TO "backup_reader" USING (true);