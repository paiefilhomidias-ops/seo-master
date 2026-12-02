CREATE TABLE "yta_cache" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"key" text NOT NULL,
	"data" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"youtube_channel_id" text NOT NULL,
	"title" text NOT NULL,
	"handle" text,
	"thumbnail_url" text,
	"description" text DEFAULT '' NOT NULL,
	"country" text,
	"channel_published_at" timestamp with time zone,
	"uploads_playlist_id" text,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"refresh_token_enc" text,
	"access_token_enc" text,
	"access_token_expires_at" timestamp with time zone,
	"currency" text DEFAULT 'BRL' NOT NULL,
	"revenue_status" text DEFAULT 'unknown' NOT NULL,
	"reach_job_id" text,
	"reach_status" text DEFAULT 'not_started' NOT NULL,
	"reach_processed_until" timestamp with time zone,
	"channel_id" uuid,
	"agent_access" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"share_revenue" boolean DEFAULT false NOT NULL,
	"agent_digest" jsonb,
	"last_synced_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone,
	"data_through" text,
	"last_error" text,
	"connected_by" uuid NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"day" text NOT NULL,
	"content_type" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"step" text,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "yta_oauth_states" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state_hash" text NOT NULL,
	"code_verifier_enc" text NOT NULL,
	"include_revenue" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "yta_oauth_states_state_hash_unique" UNIQUE("state_hash")
);
--> statement-breakpoint
CREATE TABLE "yta_reach_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"day" text NOT NULL,
	"youtube_video_id" text NOT NULL,
	"impressions" bigint NOT NULL,
	"ctr" jsonb NOT NULL,
	"report_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_reach_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"report_id" text NOT NULL,
	"day" text NOT NULL,
	"report_created_at" timestamp with time zone NOT NULL,
	"rows" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_ids" jsonb NOT NULL,
	"title" text NOT NULL,
	"period" jsonb NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data" jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "yta_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"subscribers" bigint,
	"views" bigint,
	"video_count" integer
);
--> statement-breakpoint
CREATE TABLE "yta_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"youtube_video_id" text NOT NULL,
	"title" text NOT NULL,
	"published_at" timestamp with time zone,
	"duration_sec" integer,
	"thumbnail_url" text,
	"privacy_status" text,
	"live_broadcast" text,
	"content_type" text,
	"views" bigint,
	"likes" bigint,
	"comments" bigint,
	"stats_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "yta_cache" ADD CONSTRAINT "yta_cache_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_cache" ADD CONSTRAINT "yta_cache_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_connections" ADD CONSTRAINT "yta_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_connections" ADD CONSTRAINT "yta_connections_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_connections" ADD CONSTRAINT "yta_connections_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_daily" ADD CONSTRAINT "yta_daily_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_daily" ADD CONSTRAINT "yta_daily_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_events" ADD CONSTRAINT "yta_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_events" ADD CONSTRAINT "yta_events_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_jobs" ADD CONSTRAINT "yta_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_jobs" ADD CONSTRAINT "yta_jobs_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_jobs" ADD CONSTRAINT "yta_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_oauth_states" ADD CONSTRAINT "yta_oauth_states_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_oauth_states" ADD CONSTRAINT "yta_oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reach_daily" ADD CONSTRAINT "yta_reach_daily_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reach_daily" ADD CONSTRAINT "yta_reach_daily_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reach_reports" ADD CONSTRAINT "yta_reach_reports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reach_reports" ADD CONSTRAINT "yta_reach_reports_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reports" ADD CONSTRAINT "yta_reports_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_reports" ADD CONSTRAINT "yta_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_snapshots" ADD CONSTRAINT "yta_snapshots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_snapshots" ADD CONSTRAINT "yta_snapshots_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_videos" ADD CONSTRAINT "yta_videos_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "yta_videos" ADD CONSTRAINT "yta_videos_connection_id_yta_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."yta_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "yta_cache_uq" ON "yta_cache" USING btree ("connection_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "yta_connections_ws_yt_uq" ON "yta_connections" USING btree ("workspace_id","youtube_channel_id");--> statement-breakpoint
CREATE INDEX "yta_connections_next_idx" ON "yta_connections" USING btree ("next_sync_at");--> statement-breakpoint
CREATE UNIQUE INDEX "yta_daily_uq" ON "yta_daily" USING btree ("connection_id","day","content_type");--> statement-breakpoint
CREATE INDEX "yta_events_conn_idx" ON "yta_events" USING btree ("connection_id","created_at");--> statement-breakpoint
CREATE INDEX "yta_jobs_status_idx" ON "yta_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "yta_jobs_conn_idx" ON "yta_jobs" USING btree ("connection_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "yta_reach_uq" ON "yta_reach_daily" USING btree ("connection_id","day","youtube_video_id");--> statement-breakpoint
CREATE INDEX "yta_reach_day_idx" ON "yta_reach_daily" USING btree ("connection_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "yta_reach_reports_uq" ON "yta_reach_reports" USING btree ("connection_id","report_id");--> statement-breakpoint
CREATE INDEX "yta_reports_ws_idx" ON "yta_reports" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "yta_snapshots_idx" ON "yta_snapshots" USING btree ("connection_id","taken_at");--> statement-breakpoint
CREATE UNIQUE INDEX "yta_videos_uq" ON "yta_videos" USING btree ("connection_id","youtube_video_id");--> statement-breakpoint
CREATE INDEX "yta_videos_pub_idx" ON "yta_videos" USING btree ("connection_id","published_at");