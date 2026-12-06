-- =====================================================================
-- Segurança, privacidade e permissões (Bloco 28).
--  * Credenciais, sessões, tokens, limites, aprovações, exportações, registros retidos e
--    histórico de acesso: só o servidor (RLS ativo, nenhum acesso para app_user).
--  * Atividade da conta: somente inclusão (gatilho contra UPDATE/DELETE/TRUNCATE).
--  * Conversas privadas por padrão: só quem criou vê; conversas de projeto e as compartilhadas
--    com o workspace ficam visíveis aos membros. Mensagens seguem a conversa.
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auth_credentials', 'auth_sessions', 'auth_tokens', 'auth_rate_limits', 'account_activity', 'security_approvals', 'data_exports', 'retained_records', 'conversation_access_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM app_user', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Retenção: registros só podem ser apagados depois de 180 dias (política de retenção); nunca alterados.
CREATE OR REPLACE FUNCTION app.account_activity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.created_at < now() - interval '180 days' THEN
    RETURN OLD;
  END IF;
  -- Exclusão da conta a pedido do titular (LGPD): só na transação que marcou este usuário.
  IF TG_OP = 'DELETE' AND current_setting('app.erasure_user', true) = OLD.user_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Atividade da conta é somente inclusão (% em %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER account_activity_append_only BEFORE UPDATE OR DELETE ON account_activity FOR EACH ROW EXECUTE FUNCTION app.account_activity_guard();
--> statement-breakpoint
CREATE TRIGGER account_activity_no_truncate BEFORE TRUNCATE ON account_activity FOR EACH STATEMENT EXECUTE FUNCTION app.forbid_audit_change();
--> statement-breakpoint
ALTER TABLE agent_conversations ADD CONSTRAINT agent_conversations_visibility_check CHECK (visibility IN ('private', 'workspace'));
--> statement-breakpoint
DROP POLICY IF EXISTS agent_conversations_select ON agent_conversations;
--> statement-breakpoint
DROP POLICY IF EXISTS agent_conversations_update ON agent_conversations;
--> statement-breakpoint
CREATE POLICY agent_conversations_select ON agent_conversations FOR SELECT TO app_user USING (
  app.is_member(workspace_id)
  AND (created_by = app.current_user_id() OR visibility = 'workspace' OR project_id IS NOT NULL)
);
--> statement-breakpoint
CREATE POLICY agent_conversations_update ON agent_conversations FOR UPDATE TO app_user
  USING (app.can_write(workspace_id) AND (created_by = app.current_user_id() OR visibility = 'workspace' OR project_id IS NOT NULL))
  WITH CHECK (app.can_write(workspace_id));
--> statement-breakpoint
-- Excluir uma conversa: somente quem a criou.
CREATE POLICY agent_conversations_delete ON agent_conversations FOR DELETE TO app_user
  USING (app.can_write(workspace_id) AND created_by = app.current_user_id());
--> statement-breakpoint
GRANT DELETE ON agent_conversations TO app_user;
--> statement-breakpoint
DROP POLICY IF EXISTS agent_messages_select ON agent_messages;
--> statement-breakpoint
DROP POLICY IF EXISTS agent_messages_insert ON agent_messages;
--> statement-breakpoint
DROP POLICY IF EXISTS agent_messages_update ON agent_messages;
--> statement-breakpoint
CREATE POLICY agent_messages_select ON agent_messages FOR SELECT TO app_user USING (
  app.is_member(workspace_id) AND EXISTS (SELECT 1 FROM agent_conversations c WHERE c.id = agent_messages.conversation_id)
);
--> statement-breakpoint
CREATE POLICY agent_messages_insert ON agent_messages FOR INSERT TO app_user WITH CHECK (
  app.can_write(workspace_id) AND EXISTS (SELECT 1 FROM agent_conversations c WHERE c.id = agent_messages.conversation_id)
);
--> statement-breakpoint
CREATE POLICY agent_messages_update ON agent_messages FOR UPDATE TO app_user
  USING (app.can_write(workspace_id) AND EXISTS (SELECT 1 FROM agent_conversations c WHERE c.id = agent_messages.conversation_id))
  WITH CHECK (app.can_write(workspace_id));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (lower(email));
