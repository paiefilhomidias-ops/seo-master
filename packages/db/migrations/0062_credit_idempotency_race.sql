-- Bloco 34 (validação em Postgres real): as funções de crédito conferiam a chave de idempotência
-- ANTES de travar a carteira. Duas requisições simultâneas (ex.: o primeiro acesso de uma conta abre
-- várias telas ao mesmo tempo, e todas pedem a concessão mensal) passavam pela conferência, uma
-- concedia e a outra falhava com "duplicate key credit_ledger_idem_uq" (erro 500). No PGlite, com uma
-- única conexão, as transações nunca se sobrepõem e o defeito não aparecia.
-- Correção: conferir de novo DEPOIS do `FOR UPDATE` da carteira. Cada comando de uma função volátil
-- vê um novo instantâneo; a segunda transação espera a trava, enxerga o lançamento já confirmado e
-- devolve o mesmo resultado, como uma repetição idempotente. Assinaturas e permissões não mudam.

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
  IF p_key IS NOT NULL THEN
    SELECT id INTO hid FROM credit_holds WHERE workspace_id = p_ws AND key = p_key AND status = 'held';
    IF FOUND THEN RETURN hid; END IF;
  END IF;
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
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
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
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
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
  IF p_key IS NOT NULL THEN
    SELECT balance_after INTO prev FROM credit_ledger WHERE workspace_id = p_ws AND idempotency_key = p_key;
    IF FOUND THEN RETURN prev; END IF;
  END IF;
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
