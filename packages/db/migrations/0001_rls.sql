-- =====================================================================
-- Isolamento de dados (RLS) e integridade entre tenants.
--
-- Toda requisição de usuário roda numa transação com:
--   select set_config('app.user_id', '<uuid>', true);  set local role app_user;
-- (ver packages/db/src/client.ts -> withUser). Em produção no Supabase,
-- app.current_user_id() passa a retornar auth.uid() (ver docs/ARQUITETURA.md).
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.is_member(ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM workspace_members m
    WHERE m.workspace_id = ws AND m.user_id = app.current_user_id()
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.can_write(ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM workspace_members m
    WHERE m.workspace_id = ws AND m.user_id = app.current_user_id()
      AND m.role IN ('owner', 'admin', 'editor')
  )
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, app TO app_user;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_user;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint

-- ---------- Integridade: filhos sempre no mesmo workspace do pai ----------
ALTER TABLE ideas ADD CONSTRAINT ideas_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE projects ADD CONSTRAINT projects_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE idea_messages ADD CONSTRAINT idea_messages_idea_ws_fk
  FOREIGN KEY (idea_id, workspace_id) REFERENCES ideas (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE idea_briefings ADD CONSTRAINT idea_briefings_idea_ws_fk
  FOREIGN KEY (idea_id, workspace_id) REFERENCES ideas (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_contexts ADD CONSTRAINT project_contexts_project_ws_fk
  FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint

-- ---------- Identidade ----------
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY users_select ON users FOR SELECT TO app_user USING (
  id = app.current_user_id()
  OR EXISTS (
    SELECT 1 FROM workspace_members a JOIN workspace_members b ON a.workspace_id = b.workspace_id
    WHERE a.user_id = app.current_user_id() AND b.user_id = users.id
  )
);
--> statement-breakpoint
CREATE POLICY users_update_self ON users FOR UPDATE TO app_user
  USING (id = app.current_user_id()) WITH CHECK (id = app.current_user_id());
--> statement-breakpoint

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY workspaces_select ON workspaces FOR SELECT TO app_user
  USING (app.is_member(id) OR created_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY workspaces_insert ON workspaces FOR INSERT TO app_user
  WITH CHECK (created_by = app.current_user_id());
--> statement-breakpoint
CREATE POLICY workspaces_update ON workspaces FOR UPDATE TO app_user
  USING (app.can_write(id)) WITH CHECK (app.can_write(id));
--> statement-breakpoint

ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY members_select ON workspace_members FOR SELECT TO app_user USING (app.is_member(workspace_id));
--> statement-breakpoint
-- Criador do workspace entra como owner; demais inclusões só por owner/admin.
CREATE POLICY members_insert ON workspace_members FOR INSERT TO app_user WITH CHECK (
  (user_id = app.current_user_id() AND role = 'owner'
    AND EXISTS (SELECT 1 FROM workspaces w WHERE w.id = workspace_id AND w.created_by = app.current_user_id()))
  OR EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id = workspace_members.workspace_id
             AND m.user_id = app.current_user_id() AND m.role IN ('owner', 'admin'))
);
--> statement-breakpoint

-- ---------- Tabelas de negócio: leitura por membros, escrita por editores ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'channels', 'files', 'ideas', 'idea_messages', 'idea_briefings',
    'projects', 'project_contexts', 'domain_events', 'usage_events'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- Contextos entregues a agentes são imutáveis: sem UPDATE/DELETE para usuários.
DROP POLICY project_contexts_update ON project_contexts;
--> statement-breakpoint
DROP POLICY project_contexts_delete ON project_contexts;
