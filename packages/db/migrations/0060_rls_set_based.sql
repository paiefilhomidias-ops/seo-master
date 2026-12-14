-- =====================================================================
-- Bloco 32 — Desempenho: políticas RLS avaliadas por CONJUNTO, não por linha.
--
-- Medido: app.is_member(workspace_id) / app.can_write(workspace_id) são funções SECURITY
-- DEFINER (não podem ser expandidas pelo planejador), então rodavam uma subconsulta em
-- workspace_members PARA CADA LINHA lida. Contar 5.000 notificações custava ~51 ms; na forma
-- por conjunto, ~2,7 ms (a lista de workspaces do usuário é calculada uma vez por consulta).
--
-- A regra de acesso é a MESMA: "workspace_id pertence a um workspace do qual o usuário é membro"
-- (ou com papel de escrita). COALESCE(…, false) preserva o resultado falso quando o valor é nulo.
-- Reescreve apenas chamadas com argumento simples (coluna); expressões compostas ficam como estão.
-- As funções antigas continuam existindo (usadas dentro de outras funções).
-- =====================================================================
CREATE OR REPLACE FUNCTION app.member_workspaces() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = app.current_user_id()
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.writable_workspaces() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.workspace_id FROM workspace_members m
  WHERE m.user_id = app.current_user_id() AND m.role IN ('owner', 'admin', 'editor')
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.member_workspaces() TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.writable_workspaces() TO app_user;
--> statement-breakpoint
DO $$
DECLARE
  p record;
  q text;
  c text;
  stmt text;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies
    WHERE schemaname = 'public'
      -- workspace_members fica como está: as próprias funções consultam essa tabela (evita recursão).
      AND tablename <> 'workspace_members'
      AND (coalesce(qual, '') ~ 'app\.(is_member|can_write)\([a-z_.]+\)' OR coalesce(with_check, '') ~ 'app\.(is_member|can_write)\([a-z_.]+\)'
           OR coalesce(qual, '') ~ 'app\.current_user_id\(\)' OR coalesce(with_check, '') ~ 'app\.current_user_id\(\)')
  LOOP
    q := p.qual;
    c := p.with_check;
    IF q IS NOT NULL THEN
      q := regexp_replace(q, 'app\.current_user_id\(\)', '(SELECT app.current_user_id())', 'g');
      q := regexp_replace(q, 'app\.is_member\(([a-z_.]+)\)', 'COALESCE((\1 IN (SELECT app.member_workspaces())), false)', 'g');
      q := regexp_replace(q, 'app\.can_write\(([a-z_.]+)\)', 'COALESCE((\1 IN (SELECT app.writable_workspaces())), false)', 'g');
    END IF;
    IF c IS NOT NULL THEN
      c := regexp_replace(c, 'app\.current_user_id\(\)', '(SELECT app.current_user_id())', 'g');
      c := regexp_replace(c, 'app\.is_member\(([a-z_.]+)\)', 'COALESCE((\1 IN (SELECT app.member_workspaces())), false)', 'g');
      c := regexp_replace(c, 'app\.can_write\(([a-z_.]+)\)', 'COALESCE((\1 IN (SELECT app.writable_workspaces())), false)', 'g');
    END IF;
    stmt := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    IF q IS NOT NULL THEN stmt := stmt || ' USING (' || q || ')'; END IF;
    IF c IS NOT NULL THEN stmt := stmt || ' WITH CHECK (' || c || ')'; END IF;
    EXECUTE stmt;
  END LOOP;
END $$;
