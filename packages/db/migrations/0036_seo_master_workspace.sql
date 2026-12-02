CREATE TABLE "editorial_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"project_id" uuid,
	"title" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"format" text DEFAULT 'video' NOT NULL,
	"stage" text DEFAULT 'idea' NOT NULL,
	"planned_date" text,
	"planned_time" text,
	"youtube_video_id" text,
	"publish_state" text DEFAULT 'planned' NOT NULL,
	"publish_checked_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"scheduled_for" timestamp with time zone,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'event' NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"project_id" uuid,
	"channel_id" uuid,
	"content_id" uuid,
	"recurrence" jsonb,
	"exceptions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reminder_minutes" integer,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"timezone" text DEFAULT 'America/Sao_Paulo' NOT NULL,
	"week_start" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_statuses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"label" text NOT NULL,
	"category" text NOT NULL,
	"color" text DEFAULT '#8f8f8f' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_task_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "work_task_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"actor_id" uuid,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "status_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "assignee_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "team_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "content_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "kind" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "start_date" text;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "recurrence" jsonb;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "reminder_minutes" integer;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD COLUMN "execution" jsonb;--> statement-breakpoint
ALTER TABLE "yta_videos" ADD COLUMN "publish_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "editorial_items" ADD CONSTRAINT "editorial_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_items" ADD CONSTRAINT "editorial_items_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_items" ADD CONSTRAINT "editorial_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "editorial_items" ADD CONSTRAINT "editorial_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_events" ADD CONSTRAINT "work_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_events" ADD CONSTRAINT "work_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_events" ADD CONSTRAINT "work_events_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_events" ADD CONSTRAINT "work_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_settings" ADD CONSTRAINT "work_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_statuses" ADD CONSTRAINT "work_statuses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_comments" ADD CONSTRAINT "work_task_comments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_comments" ADD CONSTRAINT "work_task_comments_task_id_work_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."work_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_comments" ADD CONSTRAINT "work_task_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_history" ADD CONSTRAINT "work_task_history_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_history" ADD CONSTRAINT "work_task_history_task_id_work_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."work_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_task_history" ADD CONSTRAINT "work_task_history_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "editorial_items_ws_idx" ON "editorial_items" USING btree ("workspace_id","planned_date");--> statement-breakpoint
CREATE INDEX "editorial_items_channel_idx" ON "editorial_items" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "work_events_ws_idx" ON "work_events" USING btree ("workspace_id","start_at");--> statement-breakpoint
CREATE INDEX "work_statuses_ws_idx" ON "work_statuses" USING btree ("workspace_id","position");--> statement-breakpoint
CREATE INDEX "work_task_comments_task_idx" ON "work_task_comments" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "work_task_history_task_idx" ON "work_task_history" USING btree ("task_id","created_at");--> statement-breakpoint
ALTER TABLE "work_tasks" ADD CONSTRAINT "work_tasks_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD CONSTRAINT "work_tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_tasks" ADD CONSTRAINT "work_tasks_team_id_agent_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."agent_teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_tasks_parent_idx" ON "work_tasks" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_tasks_series_uq" ON "work_tasks" USING btree ("series_id","due_date");