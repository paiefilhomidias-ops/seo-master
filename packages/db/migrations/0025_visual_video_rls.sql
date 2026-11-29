-- Vídeo do Visual Studio (Fase 2): isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['visual_videos', 'visual_video_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE visual_videos ADD CONSTRAINT visual_videos_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE visual_video_versions ADD CONSTRAINT visual_video_versions_ws_fk FOREIGN KEY (video_id, workspace_id) REFERENCES visual_videos (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE visual_videos ADD CONSTRAINT visual_videos_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE visual_videos ADD CONSTRAINT visual_videos_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
