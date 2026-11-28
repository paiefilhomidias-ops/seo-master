-- Shorts Architect: permissões, isolamento por workspace e integridade entre tenants.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
ALTER TABLE shorts_projects ADD CONSTRAINT shorts_projects_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE shorts_media ADD CONSTRAINT shorts_media_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shorts_versions', 'shorts_jobs', 'shorts_events'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (short_id, workspace_id) REFERENCES shorts_projects (id, workspace_id) ON DELETE CASCADE', t, t || '_short_ws_fk');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['shorts_projects', 'shorts_versions', 'shorts_media', 'shorts_jobs', 'shorts_research', 'caption_styles', 'shorts_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['shorts_projects', 'shorts_media', 'shorts_jobs', 'caption_styles'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE shorts_media ADD CONSTRAINT shorts_media_short_ws_fk FOREIGN KEY (short_id, workspace_id) REFERENCES shorts_projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE files ADD CONSTRAINT files_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE shorts_media ADD CONSTRAINT shorts_media_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
-- Estilos de legenda podem ser excluídos; versões, eventos e pesquisas são histórico (sem update/delete).
CREATE POLICY caption_styles_delete ON caption_styles FOR DELETE TO app_user USING (app.can_write(workspace_id));
