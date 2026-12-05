-- =====================================================================
-- Admin Panel (Bloco 26): isolamento e imutabilidade.
--  * Tabelas administrativas: RLS ativo e nenhum acesso para app_user (só o servidor/sistema).
--  * Auditoria (admin_audit, mkt_audit, billing_audit), eventos de segurança e versões de
--    configuração são SOMENTE INCLUSÃO: o gatilho recusa UPDATE, DELETE e TRUNCATE.
--  * Papéis administrativos aceitos no banco: owner, admin, operator, analyst.
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['admin_audit', 'security_events', 'platform_incidents', 'integration_checks', 'platform_settings', 'platform_settings_versions', 'recovery_runs', 'platform_backups'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM app_user', t);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.forbid_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Registro de auditoria é somente inclusão (% em %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['admin_audit', 'security_events', 'platform_settings_versions', 'mkt_audit', 'billing_audit'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION app.forbid_audit_change()', t || '_append_only', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION app.forbid_audit_change()', t || '_no_truncate', t);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE mkt_admins ADD CONSTRAINT mkt_admins_role_check CHECK (role IN ('owner', 'admin', 'operator', 'analyst'));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_created_idx ON users (created_at);
