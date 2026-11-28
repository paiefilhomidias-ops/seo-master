-- AI Agent Studio: permissões, isolamento e integridade.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
ALTER TABLE workflows ADD CONSTRAINT workflows_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE custom_agent_versions ADD CONSTRAINT custom_agent_versions_agent_ws_fk FOREIGN KEY (agent_id, workspace_id) REFERENCES custom_agents (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_test_runs ADD CONSTRAINT agent_test_runs_agent_ws_fk FOREIGN KEY (agent_id, workspace_id) REFERENCES custom_agents (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE workflow_runs ADD CONSTRAINT workflow_runs_wf_ws_fk FOREIGN KEY (workflow_id, workspace_id) REFERENCES workflows (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custom_agent_versions', 'agent_test_runs', 'workflows', 'workflow_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['workflows', 'workflow_runs'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Versões e testes são histórico (imutáveis para usuários).
-- Memória individual de agentes pode ser gerenciada (removida) pelo usuário: política de DELETE já existe em memory_entries.
SELECT 1;
