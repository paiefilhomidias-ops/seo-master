-- =====================================================================
-- Plans & Credits (Bloco 25): isolamento, funções da carteira e dados iniciais.
--
-- Regras:
--  * Catálogo (planos, pacotes, regras): leitura para app_user; escrita só pelo servidor (sistema).
--  * Carteira, lotes, reservas, assinaturas e pagamentos: leitura pelos membros do workspace;
--    nenhuma escrita direta por app_user. Mudanças de saldo só por funções:
--      - app.credit_hold / app.credit_release / app.credit_debit: o usuário só RESERVA, LIBERA
--        e DEBITA créditos do próprio workspace (nunca credita);
--      - app.credit_grant / app.credit_take: só o sistema (concessões, compras, estornos, ajustes).
--  * Webhooks, auditoria e custos confirmados: sem acesso para app_user.
-- =====================================================================

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['billing_plans', 'billing_packs', 'billing_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON %I TO app_user', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (true)', t || '_select', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['credit_wallets', 'credit_lots', 'credit_holds', 'billing_subscriptions', 'billing_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT ON %I TO app_user', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['billing_webhook_events', 'billing_audit', 'provider_cost_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON %I FROM app_user', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- O livro-razão passa a ser escrito só pelas funções abaixo (antes app_user podia inserir débitos).
DROP POLICY IF EXISTS credit_ledger_insert ON credit_ledger;
--> statement-breakpoint
-- Histórico de consumo não pode ser alterado nem apagado por usuários.
DROP POLICY IF EXISTS usage_events_update ON usage_events;
--> statement-breakpoint
DROP POLICY IF EXISTS usage_events_delete ON usage_events;
--> statement-breakpoint

-- ---------- Funções internas (sem EXECUTE para app_user) ----------

-- Vence lotes expirados (lançamento "expire") e devolve o saldo atual. Exige a carteira travada.
CREATE OR REPLACE FUNCTION app.credit_expire_locked(p_ws uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l record; bal integer;
BEGIN
  SELECT balance INTO bal FROM credit_wallets WHERE workspace_id = p_ws;
  FOR l IN SELECT id, remaining, source FROM credit_lots
           WHERE workspace_id = p_ws AND remaining > 0 AND expires_at IS NOT NULL AND expires_at <= now()
           ORDER BY expires_at FOR UPDATE LOOP
    UPDATE credit_lots SET remaining = 0 WHERE id = l.id;
    INSERT INTO credit_ledger (workspace_id, delta, reason, description, balance_before, balance_after, idempotency_key)
    VALUES (p_ws, -l.remaining, 'expire', CASE l.source WHEN 'plan' THEN 'Créditos do plano não usados no período' ELSE 'Créditos vencidos' END,
            bal, bal - l.remaining, 'expire:' || l.id);
    bal := bal - l.remaining;
  END LOOP;
  UPDATE credit_wallets SET balance = bal, updated_at = now() WHERE workspace_id = p_ws;
  RETURN bal;
END $$;
--> statement-breakpoint

-- Consome lotes (os que vencem antes primeiro); o que faltar vira dívida. Exige a carteira travada.
CREATE OR REPLACE FUNCTION app.credit_consume_locked(p_ws uuid, p_amount integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l record; rest integer := p_amount; take integer;
BEGIN
  FOR l IN SELECT id, remaining FROM credit_lots
           WHERE workspace_id = p_ws AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())
           ORDER BY expires_at NULLS LAST, created_at FOR UPDATE LOOP
    EXIT WHEN rest <= 0;
    take := least(rest, l.remaining);
    UPDATE credit_lots SET remaining = remaining - take WHERE id = l.id;
    rest := rest - take;
  END LOOP;
  UPDATE credit_wallets SET balance = balance - p_amount, debt = debt + greatest(rest, 0), updated_at = now() WHERE workspace_id = p_ws;
  RETURN (SELECT balance FROM credit_wallets WHERE workspace_id = p_ws);
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.credit_lock(p_ws uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO credit_wallets (workspace_id) VALUES (p_ws) ON CONFLICT (workspace_id) DO NOTHING;
  PERFORM 1 FROM credit_wallets WHERE workspace_id = p_ws FOR UPDATE;
  RETURN app.credit_expire_locked(p_ws);
END $$;
--> statement-breakpoint

-- ---------- Funções do usuário (só sobre o próprio workspace; nunca creditam) ----------

-- Reserva o custo previsto. Falha (P0001 insufficient_credits) se o disponível não cobrir.
CREATE OR REPLACE FUNCTION app.credit_hold(p_ws uuid, p_amount integer, p_resource text, p_purpose text, p_agent text, p_project uuid, p_key text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE bal integer; held integer; hid uuid;
BEGIN
  IF NOT app.is_member(p_ws) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_amount < 0 THEN RAISE EXCEPTION 'invalid amount' USING ERRCODE = '22023'; END IF;
  IF p_key IS NOT NULL THEN
    SELECT id INTO hid FROM credit_holds WHERE workspace_id = p_ws AND key = p_key AND status = 'held';
    IF FOUND THEN RETURN hid; END IF;
  END IF;
  bal := app.credit_lock(p_ws);
  UPDATE credit_holds SET status = 'expired', reason = 'Reserva vencida sem conclusão', settled_at = now()
    WHERE workspace_id = p_ws AND status = 'held' AND expires_at <= now();
  SELECT coalesce(sum(amount), 0)::integer INTO held FROM credit_holds WHERE workspace_id = p_ws AND status = 'held';
  IF bal - held < p_amount OR bal - held <= 0 THEN
    RAISE EXCEPTION 'insufficient_credits' USING ERRCODE = 'P0001', DETAIL = (bal - held)::text;
  END IF;
  INSERT INTO credit_holds (workspace_id, user_id, amount, resource, purpose, agent_slug, project_id, key, expires_at)
  VALUES (p_ws, app.current_user_id(), p_amount, p_resource, p_purpose, p_agent, p_project, p_key, now() + interval '30 minutes')
  RETURNING id INTO hid;
  RETURN hid;
END $$;
--> statement-breakpoint

-- Libera uma reserva (operação falhou ou foi interrompida): nada é cobrado.
CREATE OR REPLACE FUNCTION app.credit_release(p_hold uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE ws uuid;
BEGIN
  SELECT workspace_id INTO ws FROM credit_holds WHERE id = p_hold;
  IF ws IS NULL THEN RETURN; END IF;
  IF NOT app.is_member(ws) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  UPDATE credit_holds SET status = 'released', reason = left(p_reason, 500), settled_at = now() WHERE id = p_hold AND status = 'held';
END $$;
--> statement-breakpoint

-- Debita o consumo real (e liquida a reserva, se houver). Idempotente por p_key.
CREATE OR REPLACE FUNCTION app.credit_debit(p_ws uuid, p_amount integer, p_reason text, p_description text, p_usage_event uuid, p_hold uuid,
                                            p_resource text, p_agent text, p_project uuid, p_key text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prev integer; bal integer; after integer;
BEGIN
  IF NOT app.is_member(p_ws) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_amount < 0 OR p_reason NOT IN ('usage', 'hire') THEN RAISE EXCEPTION 'invalid debit' USING ERRCODE = '22023'; END IF;
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
  bal := app.credit_lock(p_ws);
  IF p_hold IS NOT NULL THEN
    UPDATE credit_holds SET status = 'settled', settled_amount = p_amount, settled_at = now()
      WHERE id = p_hold AND workspace_id = p_ws AND status IN ('held', 'expired');
  END IF;
  IF p_amount = 0 THEN RETURN bal; END IF;
  after := app.credit_consume_locked(p_ws, p_amount);
  INSERT INTO credit_ledger (workspace_id, delta, reason, description, usage_event_id, hold_id, resource, agent_slug, project_id,
                             idempotency_key, balance_before, balance_after, created_by)
  VALUES (p_ws, -p_amount, p_reason, left(p_description, 300), p_usage_event, p_hold, p_resource, p_agent, p_project,
          p_key, bal, after, app.current_user_id());
  RETURN after;
END $$;
--> statement-breakpoint

-- ---------- Funções do sistema ----------

-- Concede créditos (plano, pacote, estorno, ajuste). Quita a dívida primeiro. Idempotente por p_key.
CREATE OR REPLACE FUNCTION app.credit_grant(p_ws uuid, p_amount integer, p_source text, p_ref text, p_expires timestamptz, p_reason text,
                                            p_description text, p_key text, p_payment uuid, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prev integer; bal integer; d integer; pay integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'invalid grant' USING ERRCODE = '22023'; END IF;
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
  bal := app.credit_lock(p_ws);
  SELECT debt INTO d FROM credit_wallets WHERE workspace_id = p_ws;
  pay := least(d, p_amount);
  IF p_amount - pay > 0 THEN
    INSERT INTO credit_lots (workspace_id, source, ref, granted, remaining, expires_at, payment_id)
    VALUES (p_ws, p_source, p_ref, p_amount, p_amount - pay, p_expires, p_payment);
  END IF;
  UPDATE credit_wallets SET balance = balance + p_amount, debt = debt - pay, updated_at = now() WHERE workspace_id = p_ws;
  INSERT INTO credit_ledger (workspace_id, delta, reason, description, idempotency_key, balance_before, balance_after, payment_id, created_by)
  VALUES (p_ws, p_amount, p_reason, left(p_description, 300), p_key, bal, bal + p_amount, p_payment, p_actor);
  RETURN bal + p_amount;
END $$;
--> statement-breakpoint

-- Retira créditos (ajuste negativo do administrador ou reembolso de pacote: só o que resta do lote).
CREATE OR REPLACE FUNCTION app.credit_take(p_ws uuid, p_amount integer, p_payment uuid, p_reason text, p_description text, p_key text, p_actor uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE prev integer; bal integer; amt integer := p_amount; l record; take integer; after integer;
BEGIN
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
  bal := app.credit_lock(p_ws);
  IF p_payment IS NOT NULL THEN
    -- Reembolso de pacote: retira só o que ainda não foi usado daquele pagamento.
    amt := 0;
    FOR l IN SELECT id, remaining FROM credit_lots WHERE workspace_id = p_ws AND payment_id = p_payment AND remaining > 0 FOR UPDATE LOOP
      take := least(l.remaining, p_amount - amt);
      EXIT WHEN take <= 0;
      UPDATE credit_lots SET remaining = remaining - take WHERE id = l.id;
      amt := amt + take;
    END LOOP;
    IF amt = 0 THEN RETURN bal; END IF;
    UPDATE credit_wallets SET balance = balance - amt, updated_at = now() WHERE workspace_id = p_ws;
    after := bal - amt;
  ELSE
    IF amt <= 0 THEN RAISE EXCEPTION 'invalid amount' USING ERRCODE = '22023'; END IF;
    after := app.credit_consume_locked(p_ws, amt);
  END IF;
  INSERT INTO credit_ledger (workspace_id, delta, reason, description, idempotency_key, balance_before, balance_after, payment_id, created_by)
  VALUES (p_ws, -amt, p_reason, left(p_description, 300), p_key, bal, after, p_payment, p_actor);
  RETURN after;
END $$;
--> statement-breakpoint

-- Conta isenta de créditos e limites internos: o workspace interno da plataforma, ou a conta do
-- proprietário. O proprietário é o usuário configurado no servidor (PLATFORM_OWNER_USER_ID, passado
-- pelo backend) que TAMBÉM é dono ativo da plataforma vindo da configuração (mkt_admins: owner/env,
-- não revogado) e é criador e "owner" do workspace. Nada disso é controlável pelo navegador.
CREATE OR REPLACE FUNCTION app.billing_exempt(p_ws uuid, p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM workspaces w WHERE w.id = p_ws AND w.kind = 'platform')
      OR (p_owner IS NOT NULL AND EXISTS (
            SELECT 1 FROM workspaces w
              JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = p_owner AND m.role = 'owner'
              JOIN mkt_admins a ON a.user_id = p_owner AND a.role = 'owner' AND a.source = 'env' AND a.revoked_at IS NULL
             WHERE w.id = p_ws AND w.created_by = p_owner))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.billing_exempt(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.billing_exempt(uuid, uuid) TO app_user;
--> statement-breakpoint

REVOKE ALL ON FUNCTION app.credit_expire_locked(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.credit_consume_locked(uuid, integer) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.credit_lock(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.credit_grant(uuid, integer, text, text, timestamptz, text, text, text, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.credit_take(uuid, integer, uuid, text, text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.credit_hold(uuid, integer, text, text, text, uuid, text) TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.credit_release(uuid, text) TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.credit_debit(uuid, integer, text, text, uuid, uuid, text, text, uuid, text) TO app_user;
--> statement-breakpoint

-- ---------- Dados iniciais ----------
-- Os valores que já existiam no código (Gratuito: 1.000 créditos/mês e 10 agentes ativos; Criador e
-- Estúdio só com créditos e agentes) passam para o banco. Criador e Estúdio ficam como RASCUNHO sem
-- preço: o administrador define preço e limites antes de ativar. Nenhum preço é inventado aqui.
INSERT INTO billing_plans (slug, name, description, price_cents, credits, limits, status, is_default, sort) VALUES
  ('free', 'Gratuito', 'Plano inicial para conhecer a plataforma.', 0, 1000, '{"activeAgents": 10}', 'active', true, 0),
  ('creator', 'Criador', '', NULL, 10000, '{"activeAgents": 30}', 'draft', false, 10),
  ('studio', 'Estúdio', '', NULL, 50000, '{"activeAgents": 100}', 'draft', false, 20)
ON CONFLICT (slug) DO NOTHING;
--> statement-breakpoint

-- Carteiras a partir do livro-razão existente (saldo positivo vira um lote "legacy" sem validade).
INSERT INTO credit_wallets (workspace_id, balance, debt)
SELECT workspace_id, sum(delta)::integer, greatest(-sum(delta), 0)::integer FROM credit_ledger GROUP BY workspace_id
ON CONFLICT (workspace_id) DO NOTHING;
--> statement-breakpoint
INSERT INTO credit_lots (workspace_id, source, ref, granted, remaining)
SELECT workspace_id, 'legacy', 'saldo anterior ao Bloco 25', balance, balance FROM credit_wallets WHERE balance > 0;
