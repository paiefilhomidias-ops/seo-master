-- SEO Knowledge Studio: isolamento por workspace e integridade entre tabelas.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kb_libraries', 'kb_access', 'kb_sources', 'kb_source_versions', 'kb_chunks', 'kb_jobs', 'kb_events', 'kb_queries', 'kb_conversations', 'kb_messages', 'kb_notes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE kb_libraries ADD CONSTRAINT kb_libraries_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE kb_sources ADD CONSTRAINT kb_sources_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE kb_conversations ADD CONSTRAINT kb_conversations_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['kb_access', 'kb_sources', 'kb_chunks', 'kb_jobs', 'kb_events', 'kb_queries', 'kb_conversations', 'kb_notes'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (library_id, workspace_id) REFERENCES kb_libraries (id, workspace_id) ON DELETE CASCADE', t, t || '_library_ws_fk');
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE kb_source_versions ADD CONSTRAINT kb_source_versions_source_ws_fk FOREIGN KEY (source_id, workspace_id) REFERENCES kb_sources (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE kb_chunks ADD CONSTRAINT kb_chunks_source_ws_fk FOREIGN KEY (source_id, workspace_id) REFERENCES kb_sources (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE kb_messages ADD CONSTRAINT kb_messages_conv_ws_fk FOREIGN KEY (conversation_id, workspace_id) REFERENCES kb_conversations (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE kb_sources ADD CONSTRAINT kb_sources_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id);
--> statement-breakpoint
ALTER TABLE kb_libraries ADD CONSTRAINT kb_libraries_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE SET NULL (project_id);
--> statement-breakpoint
ALTER TABLE kb_libraries ADD CONSTRAINT kb_libraries_channel_ws_fk FOREIGN KEY (channel_id, workspace_id) REFERENCES channels (id, workspace_id) ON DELETE SET NULL (channel_id);
