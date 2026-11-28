-- Projects & AI Workspace: permissões, isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_files', 'work_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Notificações: cada usuário vê e marca como lidas somente as suas.
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY notifications_select ON notifications FOR SELECT TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id());
--> statement-breakpoint
CREATE POLICY notifications_insert ON notifications FOR INSERT TO app_user WITH CHECK (app.is_member(workspace_id));
--> statement-breakpoint
CREATE POLICY notifications_update ON notifications FOR UPDATE TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id());
--> statement-breakpoint
-- Referências sempre dentro do mesmo workspace.
ALTER TABLE project_files ADD CONSTRAINT project_files_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_files ADD CONSTRAINT project_files_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE work_tasks ADD CONSTRAINT work_tasks_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_conversations ADD CONSTRAINT agent_conversations_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
-- Conversas sobrevivem ao fim da contratação (continuam no AI Workspace).
ALTER TABLE agent_conversations DROP CONSTRAINT agent_conversations_hire_ws_fk;
--> statement-breakpoint
ALTER TABLE agent_conversations ADD CONSTRAINT agent_conversations_hire_ws_fk FOREIGN KEY (hire_id, workspace_id) REFERENCES agent_hires (id, workspace_id) ON DELETE SET NULL (hire_id);
--> statement-breakpoint
-- Conversas do Marketplace já existentes: agente responsável explícito.
UPDATE agent_conversations c SET agent_slug = COALESCE(h.agent_slug, 'custom-' || h.custom_agent_id::text)
  FROM agent_hires h
  WHERE c.hire_id = h.id AND c.agent_slug IS NULL;
--> statement-breakpoint
-- Arquivos já enviados ao Sigma passam a constar nos arquivos do projeto.
INSERT INTO project_files (workspace_id, project_id, file_id, category, source, added_by)
  SELECT DISTINCT ON (m.project_id, f.id) m.workspace_id, m.project_id, f.id, 'Documentos', 'sigma', f.uploaded_by
  FROM sigma_messages m CROSS JOIN LATERAL unnest(m.attachment_ids) AS a(id) JOIN files f ON f.id = a.id AND f.deleted_at IS NULL
  ON CONFLICT DO NOTHING;
