ALTER TABLE "feedback" ADD COLUMN "translation_language" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "summary_language" text DEFAULT 'en' NOT NULL;