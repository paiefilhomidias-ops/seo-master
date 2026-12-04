-- Telegram AI: cada usuário só vê e altera o próprio vínculo, códigos, sessão, histórico, aprovações, trabalhos e registro.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['telegram_links', 'telegram_link_codes', 'telegram_sessions', 'telegram_messages', 'telegram_approvals', 'telegram_jobs', 'telegram_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id())', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.is_member(workspace_id) AND user_id = app.current_user_id())', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id())', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Somente o servidor (papel de sistema): tentativas de código, atualizações recebidas e fila de saída.
ALTER TABLE telegram_code_attempts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE telegram_updates ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE telegram_outbox ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Vínculo, sessão e registros sempre no mesmo workspace do usuário.
ALTER TABLE telegram_links ADD CONSTRAINT telegram_links_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE telegram_sessions ADD CONSTRAINT telegram_sessions_link_ws_fk FOREIGN KEY (link_id, workspace_id) REFERENCES telegram_links (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE telegram_approvals ADD CONSTRAINT telegram_approvals_link_ws_fk FOREIGN KEY (link_id, workspace_id) REFERENCES telegram_links (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE telegram_jobs ADD CONSTRAINT telegram_jobs_link_ws_fk FOREIGN KEY (link_id, workspace_id) REFERENCES telegram_links (id, workspace_id) ON DELETE CASCADE;
