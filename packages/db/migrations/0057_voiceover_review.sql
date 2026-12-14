CREATE TABLE "voice_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"project_id" uuid,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text DEFAULT '' NOT NULL,
	"error" text,
	"source_kind" text NOT NULL,
	"source_label" text DEFAULT '' NOT NULL,
	"file_id" uuid NOT NULL,
	"play_file_id" uuid,
	"voice_project_id" uuid,
	"segment_map" jsonb,
	"script" jsonb,
	"style" text DEFAULT 'nao_definido' NOT NULL,
	"language" text DEFAULT 'pt' NOT NULL,
	"transcribe" boolean DEFAULT true NOT NULL,
	"requested_by" text DEFAULT 'user' NOT NULL,
	"result" jsonb,
	"actions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"previous_id" uuid,
	"report_file_id" uuid,
	"credits" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_play_file_id_files_id_fk" FOREIGN KEY ("play_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_voice_project_id_voice_projects_id_fk" FOREIGN KEY ("voice_project_id") REFERENCES "public"."voice_projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_reviews" ADD CONSTRAINT "voice_reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voice_reviews_ws_idx" ON "voice_reviews" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "voice_reviews_project_idx" ON "voice_reviews" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "voice_reviews_voice_idx" ON "voice_reviews" USING btree ("voice_project_id");--> statement-breakpoint
CREATE INDEX "voice_reviews_status_idx" ON "voice_reviews" USING btree ("status");