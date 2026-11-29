-- Channel Architect: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['channel_sessions', 'channel_messages', 'channel_versions', 'channel_assets', 'channel_links', 'channel_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
  -- Exclusão só onde faz sentido para o usuário (vínculos e propostas); versões aprovadas e histórico são preservados.
  FOREACH t IN ARRAY ARRAY['channel_links', 'channel_assets', 'channel_sessions', 'channel_messages'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE channels ADD CONSTRAINT channels_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['channel_sessions', 'channel_versions', 'channel_assets', 'channel_links', 'channel_events'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE CASCADE', t, t || '_channel_ws_fk');
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE channel_assets ADD CONSTRAINT channel_assets_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE channel_links ADD CONSTRAINT channel_links_hire_ws_fk FOREIGN KEY (hire_id, workspace_id) REFERENCES agent_hires (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
-- Projetos só se vinculam a canais do mesmo workspace.
ALTER TABLE projects ADD CONSTRAINT projects_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
--> statement-breakpoint
ALTER TABLE channel_links ADD CONSTRAINT channel_links_team_ws_fk FOREIGN KEY (team_id, workspace_id) REFERENCES agent_teams (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE channel_sessions ADD CONSTRAINT channel_sessions_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE channel_messages ADD CONSTRAINT channel_messages_session_ws_fk FOREIGN KEY (session_id, workspace_id) REFERENCES channel_sessions (id, workspace_id) ON DELETE CASCADE;
