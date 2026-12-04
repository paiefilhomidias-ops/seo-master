-- Marketing AI: dados administrativos da plataforma. RLS ativado SEM políticas para app_user:
-- usuários comuns não leem nem gravam nada; só o servidor (papel de sistema), depois de verificar
-- no backend que a sessão é de um administrador autorizado.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mkt_admins', 'mkt_settings', 'mkt_costs', 'mkt_conversations', 'mkt_messages', 'mkt_analyses', 'mkt_campaigns', 'mkt_campaign_versions', 'mkt_campaign_results', 'mkt_competitors', 'mkt_competitor_analyses', 'mkt_reports', 'mkt_recommendations', 'mkt_actions', 'mkt_audit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM app_user', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Um único workspace interno da plataforma.
CREATE UNIQUE INDEX workspaces_platform_uq ON workspaces (kind) WHERE kind = 'platform';
