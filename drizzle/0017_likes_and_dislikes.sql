ALTER TABLE "feedback" ADD COLUMN "likes" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN "dislikes" text[] DEFAULT '{}' NOT NULL;