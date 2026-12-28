-- Pause a campaign (28 Dec 2026): a campaign that is on and has `paused_at`
-- keeps its leads where they are and runs nothing. Every flow reads the
-- column, so apply this before the backend that uses it.
ALTER TABLE "app"."automations" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."automations" ADD CONSTRAINT "automations_paused_check" CHECK ("app"."automations"."paused_at" is null or "app"."automations"."enabled");
