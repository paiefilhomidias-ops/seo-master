CREATE TABLE "voice_adaptations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"voice_project_id" uuid NOT NULL,
	"style" text NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"source_text" text NOT NULL,
	"adapted_text" text NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_full_takes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"voice_project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"text" text NOT NULL,
	"settings" jsonb NOT NULL,
	"hash" text NOT NULL,
	"file_id" uuid NOT NULL,
	"duration_ms" integer NOT NULL,
	"alignment" jsonb,
	"metrics" jsonb,
	"transcript" jsonb,
	"characters" integer DEFAULT 0 NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'candidate' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_presets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"config" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voice_projects" ADD COLUMN "current_full_take_id" uuid;--> statement-breakpoint
ALTER TABLE "voice_projects" ADD COLUMN "budget_credits" integer;--> statement-breakpoint
ALTER TABLE "voice_projects" ADD COLUMN "export_approval" jsonb;--> statement-breakpoint
ALTER TABLE "voice_adaptations" ADD CONSTRAINT "voice_adaptations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_adaptations" ADD CONSTRAINT "voice_adaptations_voice_project_id_voice_projects_id_fk" FOREIGN KEY ("voice_project_id") REFERENCES "public"."voice_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_adaptations" ADD CONSTRAINT "voice_adaptations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_full_takes" ADD CONSTRAINT "voice_full_takes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_full_takes" ADD CONSTRAINT "voice_full_takes_voice_project_id_voice_projects_id_fk" FOREIGN KEY ("voice_project_id") REFERENCES "public"."voice_projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_full_takes" ADD CONSTRAINT "voice_full_takes_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_full_takes" ADD CONSTRAINT "voice_full_takes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_presets" ADD CONSTRAINT "voice_presets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_presets" ADD CONSTRAINT "voice_presets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voice_adaptations_project_idx" ON "voice_adaptations" USING btree ("voice_project_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "voice_full_takes_version_uq" ON "voice_full_takes" USING btree ("voice_project_id","version");--> statement-breakpoint
CREATE INDEX "voice_presets_ws_idx" ON "voice_presets" USING btree ("workspace_id","updated_at");