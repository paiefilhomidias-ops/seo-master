-- Voiceover Architect: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_full_takes', 'voice_adaptations', 'voice_presets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE voice_full_takes ADD CONSTRAINT voice_full_takes_project_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE voice_full_takes ADD CONSTRAINT voice_full_takes_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_adaptations ADD CONSTRAINT voice_adaptations_project_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE CASCADE;
