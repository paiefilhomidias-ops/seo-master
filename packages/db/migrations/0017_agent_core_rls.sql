-- Agent Core: permissões, isolamento por workspace e trilha de auditoria.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_runs', 'agent_comms', 'agent_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE agent_comms ADD CONSTRAINT agent_comms_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_hire_ws_fk FOREIGN KEY (hire_id, workspace_id) REFERENCES agent_hires (id, workspace_id) ON DELETE SET NULL (hire_id);
--> statement-breakpoint
-- Execuções e comunicações são trilha de auditoria: sem exclusão por usuários.
SELECT 1;
