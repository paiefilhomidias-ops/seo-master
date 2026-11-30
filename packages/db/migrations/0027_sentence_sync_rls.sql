-- ElevenLabs Sentence Sync: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_projects', 'voice_segments', 'voice_takes', 'voice_jobs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE voice_projects ADD CONSTRAINT voice_projects_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_segments ADD CONSTRAINT voice_segments_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_segments ADD CONSTRAINT voice_segments_project_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE voice_takes ADD CONSTRAINT voice_takes_segment_ws_fk FOREIGN KEY (segment_id, workspace_id) REFERENCES voice_segments (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE voice_takes ADD CONSTRAINT voice_takes_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_jobs ADD CONSTRAINT voice_jobs_project_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE voice_projects ADD CONSTRAINT voice_projects_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE voice_projects ADD CONSTRAINT voice_projects_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
