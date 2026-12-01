CREATE TABLE "spy_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"youtube_channel_id" text NOT NULL,
	"title" text NOT NULL,
	"handle" text,
	"description" text DEFAULT '' NOT NULL,
	"country" text,
	"channel_published_at" timestamp with time zone,
	"thumbnail_url" text,
	"uploads_playlist_id" text,
	"role" text DEFAULT 'competitor' NOT NULL,
	"niche" text DEFAULT '' NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"channel_id" uuid,
	"project_id" uuid,
	"monitor" text DEFAULT 'weekly' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone,
	"last_error" text,
	"owner_metrics" jsonb,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spy_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"spy_channel_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spy_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"spy_channel_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"error" text,
	"units" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "spy_quota" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" text NOT NULL,
	"units" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spy_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"channel_ids" jsonb NOT NULL,
	"data" jsonb NOT NULL,
	"period" text,
	"project_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spy_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"spy_channel_id" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text DEFAULT 'youtube_data_api' NOT NULL,
	"subscribers" bigint,
	"views" bigint,
	"video_count" integer
);
--> statement-breakpoint
CREATE TABLE "spy_video_stats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"spy_video_id" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"views" bigint,
	"likes" bigint,
	"comments" bigint
);
--> statement-breakpoint
CREATE TABLE "spy_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"spy_channel_id" uuid NOT NULL,
	"youtube_video_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"published_at" timestamp with time zone,
	"duration_sec" integer,
	"thumbnail_url" text,
	"live_broadcast" text,
	"views" bigint,
	"likes" bigint,
	"comments" bigint,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stats_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "spy_channels" ADD CONSTRAINT "spy_channels_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_channels" ADD CONSTRAINT "spy_channels_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_channels" ADD CONSTRAINT "spy_channels_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_channels" ADD CONSTRAINT "spy_channels_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_events" ADD CONSTRAINT "spy_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_events" ADD CONSTRAINT "spy_events_spy_channel_id_spy_channels_id_fk" FOREIGN KEY ("spy_channel_id") REFERENCES "public"."spy_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_jobs" ADD CONSTRAINT "spy_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_jobs" ADD CONSTRAINT "spy_jobs_spy_channel_id_spy_channels_id_fk" FOREIGN KEY ("spy_channel_id") REFERENCES "public"."spy_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_jobs" ADD CONSTRAINT "spy_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_quota" ADD CONSTRAINT "spy_quota_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_reports" ADD CONSTRAINT "spy_reports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_reports" ADD CONSTRAINT "spy_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_reports" ADD CONSTRAINT "spy_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_snapshots" ADD CONSTRAINT "spy_snapshots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_snapshots" ADD CONSTRAINT "spy_snapshots_spy_channel_id_spy_channels_id_fk" FOREIGN KEY ("spy_channel_id") REFERENCES "public"."spy_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_video_stats" ADD CONSTRAINT "spy_video_stats_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_video_stats" ADD CONSTRAINT "spy_video_stats_spy_video_id_spy_videos_id_fk" FOREIGN KEY ("spy_video_id") REFERENCES "public"."spy_videos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_videos" ADD CONSTRAINT "spy_videos_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spy_videos" ADD CONSTRAINT "spy_videos_spy_channel_id_spy_channels_id_fk" FOREIGN KEY ("spy_channel_id") REFERENCES "public"."spy_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "spy_channels_ws_yt_uq" ON "spy_channels" USING btree ("workspace_id","youtube_channel_id");--> statement-breakpoint
CREATE INDEX "spy_channels_next_idx" ON "spy_channels" USING btree ("next_sync_at");--> statement-breakpoint
CREATE INDEX "spy_events_channel_idx" ON "spy_events" USING btree ("spy_channel_id","created_at");--> statement-breakpoint
CREATE INDEX "spy_jobs_status_idx" ON "spy_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "spy_jobs_channel_idx" ON "spy_jobs" USING btree ("spy_channel_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "spy_quota_uq" ON "spy_quota" USING btree ("workspace_id","day");--> statement-breakpoint
CREATE INDEX "spy_reports_ws_idx" ON "spy_reports" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "spy_snapshots_channel_idx" ON "spy_snapshots" USING btree ("spy_channel_id","taken_at");--> statement-breakpoint
CREATE INDEX "spy_video_stats_idx" ON "spy_video_stats" USING btree ("spy_video_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "spy_videos_uq" ON "spy_videos" USING btree ("spy_channel_id","youtube_video_id");--> statement-breakpoint
CREATE INDEX "spy_videos_pub_idx" ON "spy_videos" USING btree ("spy_channel_id","published_at");