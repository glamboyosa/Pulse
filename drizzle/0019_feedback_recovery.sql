ALTER TABLE "feedback" ADD COLUMN "recording_levels" integer[];--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "balance_after" integer;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "analysis_retry_at" timestamp;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "creation_pending" boolean DEFAULT false NOT NULL;