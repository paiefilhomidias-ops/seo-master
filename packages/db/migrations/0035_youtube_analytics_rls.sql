-- YouTube Analytics: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['yta_connections', 'yta_daily', 'yta_videos', 'yta_reach_daily', 'yta_reach_reports', 'yta_snapshots', 'yta_cache', 'yta_jobs', 'yta_events', 'yta_reports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Pedidos de autorização: só o próprio usuário, dentro do workspace.
ALTER TABLE yta_oauth_states ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY yta_oauth_states_own ON yta_oauth_states FOR ALL TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id()) WITH CHECK (app.can_write(workspace_id) AND user_id = app.current_user_id());
--> statement-breakpoint
ALTER TABLE yta_connections ADD CONSTRAINT yta_connections_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['yta_daily', 'yta_videos', 'yta_reach_daily', 'yta_reach_reports', 'yta_snapshots', 'yta_cache', 'yta_jobs', 'yta_events'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (connection_id, workspace_id) REFERENCES yta_connections (id, workspace_id) ON DELETE CASCADE', t, t || '_conn_ws_fk');
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE yta_connections ADD CONSTRAINT yta_connections_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
