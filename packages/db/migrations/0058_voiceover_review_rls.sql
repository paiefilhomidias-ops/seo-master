-- =====================================================================
-- Voiceover Review (Bloco 15): isolamento por workspace e integridade.
--  * Leitura para membros; escrita para quem pode escrever no workspace.
--  * Arquivos, projeto e narração vinculados sempre do mesmo workspace.
-- =====================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON voice_reviews TO app_user;
--> statement-breakpoint
ALTER TABLE voice_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY voice_reviews_select ON voice_reviews FOR SELECT TO app_user USING (app.is_member(workspace_id));
--> statement-breakpoint
CREATE POLICY voice_reviews_insert ON voice_reviews FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id));
--> statement-breakpoint
CREATE POLICY voice_reviews_update ON voice_reviews FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id));
--> statement-breakpoint
CREATE POLICY voice_reviews_delete ON voice_reviews FOR DELETE TO app_user USING (app.can_write(workspace_id));
--> statement-breakpoint
ALTER TABLE voice_reviews ADD CONSTRAINT voice_reviews_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE voice_reviews ADD CONSTRAINT voice_reviews_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_reviews ADD CONSTRAINT voice_reviews_play_file_ws_fk FOREIGN KEY (play_file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE voice_reviews ADD CONSTRAINT voice_reviews_voice_ws_fk FOREIGN KEY (voice_project_id, workspace_id) REFERENCES voice_projects (id, workspace_id) ON DELETE SET NULL (voice_project_id);
