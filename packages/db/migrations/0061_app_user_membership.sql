-- Bloco 34: em Postgres gerenciado (Supabase, RDS, Cloud SQL…) o dono do banco não é superusuário.
-- No Postgres 16+, quem cria um papel com CREATEROLE recebe só a opção ADMIN sobre ele — é "membro",
-- mas não pode fazer `SET ROLE`. Toda requisição de usuário roda `set local role app_user` (RLS):
-- sem esta concessão, a API sobe e todas as rotas autenticadas falham com "permission denied to set
-- role". Idempotente; não faz nada para superusuários nem para quem já tem a permissão.
DO $$
DECLARE
  needs boolean;
BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN
    needs := NOT pg_has_role(current_user, 'app_user', 'SET');
  ELSE
    needs := NOT pg_has_role(current_user, 'app_user', 'MEMBER');
  END IF;
  IF needs THEN
    EXECUTE format('GRANT app_user TO %I', current_user);
  END IF;
END
$$;
