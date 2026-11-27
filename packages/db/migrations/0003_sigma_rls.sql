-- Sigma Agent: permissões, isolamento por workspace e integridade entre tenants.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
ALTER TABLE project_tasks ADD CONSTRAINT project_tasks_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sigma_messages', 'execution_plans', 'project_tasks', 'task_results', 'project_deliveries', 'memory_entries', 'project_activity'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE', t, t || '_project_ws_fk');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE task_results ADD CONSTRAINT task_results_task_ws_fk
  FOREIGN KEY (task_id, workspace_id) REFERENCES project_tasks (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
-- Registro de atividades e resultados de agentes são trilha de auditoria: sem alteração/remoção.
DROP POLICY project_activity_update ON project_activity;
--> statement-breakpoint
DROP POLICY project_activity_delete ON project_activity;
--> statement-breakpoint
DROP POLICY task_results_delete ON task_results;
