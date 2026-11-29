-- Visual Production Studio: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['visual_assets', 'visual_asset_versions', 'visual_jobs', 'visual_compositions', 'visual_composition_versions', 'visual_reports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE visual_assets ADD CONSTRAINT visual_assets_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE visual_asset_versions ADD CONSTRAINT visual_asset_versions_asset_ws_fk FOREIGN KEY (asset_id, workspace_id) REFERENCES visual_assets (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE visual_asset_versions ADD CONSTRAINT visual_asset_versions_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE visual_compositions ADD CONSTRAINT visual_compositions_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE visual_composition_versions ADD CONSTRAINT visual_composition_versions_ws_fk FOREIGN KEY (composition_id, workspace_id) REFERENCES visual_compositions (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['visual_assets', 'visual_compositions', 'visual_reports'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id)', t, t || '_project_ws_fk');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id)', t, t || '_channel_ws_fk');
  END LOOP;
END $$;
