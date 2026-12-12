-- =====================================================================
-- VoiceScript Architect (Bloco 12): isolamento por workspace e integridade entre tabelas.
--  * Leitura para membros; escrita para quem pode escrever no workspace.
--  * Vínculos (projeto, canal, ideia, narração, versões, propostas) sempre do mesmo workspace.
-- =====================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON voice_scripts, voice_script_versions, voice_script_proposals TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['voice_scripts', 'voice_script_versions', 'voice_script_proposals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE voice_scripts ADD CONSTRAINT voice_scripts_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_scripts ADD CONSTRAINT voice_scripts_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE voice_scripts ADD CONSTRAINT voice_scripts_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
--> statement-breakpoint
ALTER TABLE voice_scripts ADD CONSTRAINT voice_scripts_idea_ws_fk FOREIGN KEY (idea_id, workspace_id) REFERENCES ideas (id, workspace_id) ON DELETE SET NULL (idea_id);
--> statement-breakpoint
ALTER TABLE voice_scripts ADD CONSTRAINT voice_scripts_voice_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE SET NULL (voice_project_id);
--> statement-breakpoint
ALTER TABLE voice_script_versions ADD CONSTRAINT voice_script_versions_script_ws_fk FOREIGN KEY (script_id, workspace_id) REFERENCES voice_scripts (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE voice_script_proposals ADD CONSTRAINT voice_script_proposals_script_ws_fk FOREIGN KEY (script_id, workspace_id) REFERENCES voice_scripts (id, workspace_id) ON DELETE CASCADE;
