-- Desktop Automation: cada usuário só vê e altera os próprios dispositivos, permissões, execuções,
-- etapas, aprovações, automações salvas e registro. As chamadas dos dispositivos (token) são
-- verificadas no servidor e gravadas pelo papel de sistema, sempre com o usuário dono do dispositivo.
-- GRANT só nas tabelas deste módulo (um GRANT em todas as tabelas devolveria o acesso às tabelas
-- administrativas mkt_*, revogado na migração 0041).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['auto_devices', 'auto_policies', 'auto_automations', 'auto_executions', 'auto_steps', 'auto_approvals', 'auto_audit'] LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id())', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.is_member(workspace_id) AND user_id = app.current_user_id())', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.is_member(workspace_id) AND user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id())', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Códigos de pareamento: só o servidor lê e grava (RLS sem política + REVOKE).
ALTER TABLE auto_pair_codes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON auto_pair_codes FROM app_user;
