ALTER TABLE "project_tasks" ADD COLUMN "condition" jsonb;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "condition_result" jsonb;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "due_date" text;