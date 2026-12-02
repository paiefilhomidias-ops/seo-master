-- SEO Master Workspace: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['work_settings', 'work_statuses', 'work_task_comments', 'work_task_history', 'work_events', 'editorial_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE work_statuses ADD CONSTRAINT work_statuses_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE editorial_items ADD CONSTRAINT editorial_items_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_team_ws_fk FOREIGN KEY (team_id, workspace_id) REFERENCES agent_teams (id, workspace_id) ON DELETE SET NULL (team_id);
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_status_ws_fk FOREIGN KEY (status_id, workspace_id) REFERENCES work_statuses (id, workspace_id) ON DELETE SET NULL (status_id);
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_parent_ws_fk FOREIGN KEY (parent_id, workspace_id) REFERENCES work_tasks (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_content_ws_fk FOREIGN KEY (content_id, workspace_id) REFERENCES editorial_items (id, workspace_id) ON DELETE SET NULL (content_id);
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
--> statement-breakpoint
ALTER TABLE work_task_comments ADD CONSTRAINT work_task_comments_task_ws_fk FOREIGN KEY (task_id, workspace_id) REFERENCES work_tasks (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE work_task_history ADD CONSTRAINT work_task_history_task_ws_fk FOREIGN KEY (task_id, workspace_id) REFERENCES work_tasks (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE work_events ADD CONSTRAINT work_events_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE work_events ADD CONSTRAINT work_events_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
--> statement-breakpoint
ALTER TABLE work_events ADD CONSTRAINT work_events_content_ws_fk FOREIGN KEY (content_id, workspace_id) REFERENCES editorial_items (id, workspace_id) ON DELETE SET NULL (content_id);
--> statement-breakpoint
ALTER TABLE editorial_items ADD CONSTRAINT editorial_items_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE editorial_items ADD CONSTRAINT editorial_items_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
