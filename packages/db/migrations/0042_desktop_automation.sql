CREATE TABLE "auto_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"step_ids" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_via" text,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"execution_id" uuid,
	"device_id" uuid,
	"agent_slug" text,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_automations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"agent_slug" text NOT NULL,
	"steps" jsonb NOT NULL,
	"project_id" uuid,
	"last_run_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"platform" text DEFAULT '' NOT NULL,
	"app_version" text DEFAULT '' NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"capabilities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"roots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"agent_slug" text NOT NULL,
	"agent_name" text NOT NULL,
	"title" text NOT NULL,
	"request" text DEFAULT '' NOT NULL,
	"apps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"desktop_device_id" uuid,
	"browser_device_id" uuid,
	"project_id" uuid,
	"task_id" uuid,
	"automation_id" uuid,
	"complete_task" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"status_reason" text,
	"permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"autonomy" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"result" jsonb,
	"error" text,
	"idempotency_key" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_pair_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auto_policies" (
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"autonomy" text DEFAULT 'manual' NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auto_policies_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "auto_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"op" text NOT NULL,
	"target" text NOT NULL,
	"category" text NOT NULL,
	"params" jsonb NOT NULL,
	"why" text DEFAULT '' NOT NULL,
	"gate" text NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"claim_id" text,
	"lease_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "auto_approvals" ADD CONSTRAINT "auto_approvals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_approvals" ADD CONSTRAINT "auto_approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_approvals" ADD CONSTRAINT "auto_approvals_execution_id_auto_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."auto_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_audit" ADD CONSTRAINT "auto_audit_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_audit" ADD CONSTRAINT "auto_audit_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_audit" ADD CONSTRAINT "auto_audit_execution_id_auto_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."auto_executions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_audit" ADD CONSTRAINT "auto_audit_device_id_auto_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."auto_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_automations" ADD CONSTRAINT "auto_automations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_automations" ADD CONSTRAINT "auto_automations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_automations" ADD CONSTRAINT "auto_automations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_devices" ADD CONSTRAINT "auto_devices_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_devices" ADD CONSTRAINT "auto_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_desktop_device_id_auto_devices_id_fk" FOREIGN KEY ("desktop_device_id") REFERENCES "public"."auto_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_browser_device_id_auto_devices_id_fk" FOREIGN KEY ("browser_device_id") REFERENCES "public"."auto_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_task_id_work_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."work_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_executions" ADD CONSTRAINT "auto_executions_automation_id_auto_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."auto_automations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_pair_codes" ADD CONSTRAINT "auto_pair_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_pair_codes" ADD CONSTRAINT "auto_pair_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_policies" ADD CONSTRAINT "auto_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_policies" ADD CONSTRAINT "auto_policies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_steps" ADD CONSTRAINT "auto_steps_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_steps" ADD CONSTRAINT "auto_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auto_steps" ADD CONSTRAINT "auto_steps_execution_id_auto_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."auto_executions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auto_approvals_user_idx" ON "auto_approvals" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "auto_audit_user_idx" ON "auto_audit" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "auto_audit_exec_idx" ON "auto_audit" USING btree ("execution_id");--> statement-breakpoint
CREATE INDEX "auto_automations_user_idx" ON "auto_automations" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_devices_token_uq" ON "auto_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "auto_devices_user_idx" ON "auto_devices" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auto_executions_user_idx" ON "auto_executions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "auto_executions_status_idx" ON "auto_executions" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_executions_idem_uq" ON "auto_executions" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_pair_codes_hash_uq" ON "auto_pair_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "auto_pair_codes_user_idx" ON "auto_pair_codes" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_steps_exec_idx_uq" ON "auto_steps" USING btree ("execution_id","idx");--> statement-breakpoint
CREATE INDEX "auto_steps_status_idx" ON "auto_steps" USING btree ("status");