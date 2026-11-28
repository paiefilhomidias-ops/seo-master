-- AI Teams: permissões, isolamento por workspace e integridade entre tenants.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
ALTER TABLE agent_teams ADD CONSTRAINT agent_teams_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE agent_team_members ADD CONSTRAINT agent_team_members_team_ws_fk FOREIGN KEY (team_id, workspace_id) REFERENCES agent_teams (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_team_events ADD CONSTRAINT agent_team_events_team_ws_fk FOREIGN KEY (team_id, workspace_id) REFERENCES agent_teams (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_teams ADD CONSTRAINT project_teams_team_ws_fk FOREIGN KEY (team_id, workspace_id) REFERENCES agent_teams (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_teams ADD CONSTRAINT project_teams_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_teams', 'agent_team_members', 'project_teams', 'agent_team_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['agent_teams', 'agent_team_members', 'project_teams'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Membros podem ser removidos; equipes usam arquivamento; eventos são trilha de auditoria (sem update/delete).
CREATE POLICY agent_team_members_delete ON agent_team_members FOR DELETE TO app_user USING (app.can_write(workspace_id));
