-- =====================================================================
-- File & Storage (Bloco 30): isolamento por workspace, integridade e dados existentes.
--  * Pastas, compartilhamentos, links, envios e eventos: membros do workspace (RLS).
--  * Quem recebe um compartilhamento NÃO lê as tabelas do dono: o servidor confere a concessão
--    (asSystem) e entrega só o arquivo concedido.
--  * Links: só o hash do token é guardado; validade obrigatória.
-- =====================================================================
-- Só as tabelas novas (tabelas com acesso revogado de propósito, como códigos de pareamento, continuam fechadas).
GRANT SELECT, INSERT, UPDATE, DELETE ON file_folders, file_grants, file_links, file_uploads, file_events TO app_user;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['file_folders', 'file_grants', 'file_links', 'file_uploads', 'file_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO app_user USING (app.can_write(workspace_id))', t || '_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Histórico de operações: somente inclusão para usuários.
DROP POLICY file_events_update ON file_events;
--> statement-breakpoint
DROP POLICY file_events_delete ON file_events;
--> statement-breakpoint
-- Referências sempre dentro do mesmo workspace.
ALTER TABLE file_folders ADD CONSTRAINT file_folders_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE file_folders ADD CONSTRAINT file_folders_parent_ws_fk FOREIGN KEY (parent_id, workspace_id) REFERENCES file_folders (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE file_folders ADD CONSTRAINT file_folders_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE file_folders ADD CONSTRAINT file_folders_kind_check CHECK (kind IN ('personal', 'project', 'shared') AND (kind <> 'project' OR project_id IS NOT NULL));
--> statement-breakpoint
ALTER TABLE files ADD CONSTRAINT files_folder_ws_fk FOREIGN KEY (folder_id, workspace_id) REFERENCES file_folders (id, workspace_id) ON DELETE SET NULL (folder_id);
--> statement-breakpoint
ALTER TABLE files ADD CONSTRAINT files_status_check CHECK (status IN ('pending', 'processing', 'ready', 'failed', 'blocked'));
--> statement-breakpoint
ALTER TABLE file_grants ADD CONSTRAINT file_grants_target_check CHECK ((file_id IS NULL) <> (folder_id IS NULL));
--> statement-breakpoint
ALTER TABLE file_grants ADD CONSTRAINT file_grants_permission_check CHECK (permission IN ('view', 'download', 'edit'));
--> statement-breakpoint
ALTER TABLE file_grants ADD CONSTRAINT file_grants_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE file_grants ADD CONSTRAINT file_grants_folder_ws_fk FOREIGN KEY (folder_id, workspace_id) REFERENCES file_folders (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE file_links ADD CONSTRAINT file_links_permission_check CHECK (permission IN ('view', 'download'));
--> statement-breakpoint
ALTER TABLE file_links ADD CONSTRAINT file_links_file_ws_fk FOREIGN KEY (file_id, workspace_id) REFERENCES files (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE file_links ADD CONSTRAINT file_links_expiry_check CHECK (expires_at <= created_at + interval '31 days');
--> statement-breakpoint
-- Dados existentes: extensão, versões substituídas e origem dos arquivos gerados pelos módulos.
UPDATE files SET extension = lower(substring(name from '\.([A-Za-z0-9]{1,10})$')) WHERE name ~ '\.[A-Za-z0-9]{1,10}$';
--> statement-breakpoint
UPDATE files f SET superseded_at = n.created_at FROM files n WHERE n.previous_version_id = f.id AND f.superseded_at IS NULL;
--> statement-breakpoint
UPDATE files f SET origin = 'visual' WHERE EXISTS (SELECT 1 FROM visual_asset_versions v WHERE v.file_id = f.id);
--> statement-breakpoint
UPDATE files f SET origin = 'channels' WHERE EXISTS (SELECT 1 FROM channel_assets c WHERE c.file_id = f.id);
--> statement-breakpoint
UPDATE files f SET origin = 'voice' WHERE EXISTS (SELECT 1 FROM voice_takes v WHERE v.file_id = f.id) OR EXISTS (SELECT 1 FROM voice_full_takes v WHERE v.file_id = f.id);
