-- SpySEO: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['spy_channels', 'spy_snapshots', 'spy_videos', 'spy_video_stats', 'spy_events', 'spy_reports', 'spy_jobs', 'spy_quota'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE spy_channels ADD CONSTRAINT spy_channels_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE spy_videos ADD CONSTRAINT spy_videos_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['spy_snapshots', 'spy_videos', 'spy_events', 'spy_jobs'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (spy_channel_id, workspace_id) REFERENCES spy_channels (id, workspace_id) ON DELETE CASCADE', t, t || '_channel_ws_fk');
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE spy_video_stats ADD CONSTRAINT spy_video_stats_video_ws_fk FOREIGN KEY (spy_video_id, workspace_id) REFERENCES spy_videos (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE spy_channels ADD CONSTRAINT spy_channels_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE spy_channels ADD CONSTRAINT spy_channels_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
--> statement-breakpoint
ALTER TABLE spy_reports ADD CONSTRAINT spy_reports_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
