CREATE TABLE "caption_styles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"style" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shorts_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"workspace_id" uuid NOT NULL,
	"short_id" uuid NOT NULL,
	"type" text NOT NULL,
	"summary" text NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shorts_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"short_id" uuid NOT NULL,
	"media_id" uuid,
	"type" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"step" text DEFAULT '' NOT NULL,
	"input" jsonb NOT NULL,
	"output" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "shorts_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"short_id" uuid,
	"file_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"role" text NOT NULL,
	"probe" jsonb,
	"status" text DEFAULT 'processing' NOT NULL,
	"error" text,
	"rights" text NOT NULL,
	"rights_confirmed_at" timestamp with time zone,
	"transcript" jsonb,
	"analysis" jsonb,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shorts_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"project_id" uuid,
	"brief" jsonb NOT NULL,
	"doc" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"review" jsonb,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "shorts_research" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"brief" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shorts_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"short_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"label" text NOT NULL,
	"source" text NOT NULL,
	"doc" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "caption_styles" ADD CONSTRAINT "caption_styles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caption_styles" ADD CONSTRAINT "caption_styles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_events" ADD CONSTRAINT "shorts_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_events" ADD CONSTRAINT "shorts_events_short_id_shorts_projects_id_fk" FOREIGN KEY ("short_id") REFERENCES "public"."shorts_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_events" ADD CONSTRAINT "shorts_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_jobs" ADD CONSTRAINT "shorts_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_jobs" ADD CONSTRAINT "shorts_jobs_short_id_shorts_projects_id_fk" FOREIGN KEY ("short_id") REFERENCES "public"."shorts_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_jobs" ADD CONSTRAINT "shorts_jobs_media_id_shorts_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."shorts_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_jobs" ADD CONSTRAINT "shorts_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_media" ADD CONSTRAINT "shorts_media_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_media" ADD CONSTRAINT "shorts_media_short_id_shorts_projects_id_fk" FOREIGN KEY ("short_id") REFERENCES "public"."shorts_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_media" ADD CONSTRAINT "shorts_media_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_media" ADD CONSTRAINT "shorts_media_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_projects" ADD CONSTRAINT "shorts_projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_projects" ADD CONSTRAINT "shorts_projects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_projects" ADD CONSTRAINT "shorts_projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_research" ADD CONSTRAINT "shorts_research_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_research" ADD CONSTRAINT "shorts_research_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_versions" ADD CONSTRAINT "shorts_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_versions" ADD CONSTRAINT "shorts_versions_short_id_shorts_projects_id_fk" FOREIGN KEY ("short_id") REFERENCES "public"."shorts_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shorts_versions" ADD CONSTRAINT "shorts_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "caption_styles_ws_idx" ON "caption_styles" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "shorts_events_short_seq_idx" ON "shorts_events" USING btree ("short_id","seq");--> statement-breakpoint
CREATE INDEX "shorts_jobs_short_idx" ON "shorts_jobs" USING btree ("short_id","created_at");--> statement-breakpoint
CREATE INDEX "shorts_jobs_status_idx" ON "shorts_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "shorts_media_short_idx" ON "shorts_media" USING btree ("short_id");--> statement-breakpoint
CREATE INDEX "shorts_projects_ws_idx" ON "shorts_projects" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX "shorts_research_ws_idx" ON "shorts_research" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shorts_versions_short_number_uq" ON "shorts_versions" USING btree ("short_id","number");