-- Marketplace e créditos: permissões, isolamento e integridade.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
--> statement-breakpoint
ALTER TABLE agent_hires ADD CONSTRAINT agent_hires_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE agent_conversations ADD CONSTRAINT agent_conversations_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE custom_agents ADD CONSTRAINT custom_agents_id_ws_uq UNIQUE (id, workspace_id);
--> statement-breakpoint
ALTER TABLE agent_hires ADD CONSTRAINT agent_hires_one_source_ck CHECK ((agent_slug IS NULL) <> (custom_agent_id IS NULL));
--> statement-breakpoint
ALTER TABLE agent_hires ADD CONSTRAINT agent_hires_custom_ws_fk FOREIGN KEY (custom_agent_id, workspace_id) REFERENCES custom_agents (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_agents ADD CONSTRAINT project_agents_project_ws_fk FOREIGN KEY (project_id, workspace_id) REFERENCES projects (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE project_agents ADD CONSTRAINT project_agents_hire_ws_fk FOREIGN KEY (hire_id, workspace_id) REFERENCES agent_hires (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_conversations ADD CONSTRAINT agent_conversations_hire_ws_fk FOREIGN KEY (hire_id, workspace_id) REFERENCES agent_hires (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE agent_messages ADD CONSTRAINT agent_messages_conv_ws_fk FOREIGN KEY (conversation_id, workspace_id) REFERENCES agent_conversations (id, workspace_id) ON DELETE CASCADE;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_hires', 'project_agents', 'agent_conversations', 'agent_messages', 'custom_agents', 'credit_ledger'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO app_user USING (app.is_member(workspace_id))', t || '_select', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['agent_hires', 'project_agents', 'agent_conversations', 'agent_messages'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO app_user WITH CHECK (app.can_write(workspace_id))', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO app_user USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id))', t || '_update', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Agentes próprios: o usuário só pode deixá-los privados ou enviá-los para revisão.
-- "published"/"rejected" são definidos apenas pela revisão da plataforma (papel de sistema).
CREATE POLICY custom_agents_insert ON custom_agents FOR INSERT TO app_user
  WITH CHECK (app.can_write(workspace_id) AND visibility IN ('private', 'submitted'));
--> statement-breakpoint
CREATE POLICY custom_agents_update ON custom_agents FOR UPDATE TO app_user
  USING (app.can_write(workspace_id)) WITH CHECK (app.can_write(workspace_id) AND visibility IN ('private', 'submitted'));
--> statement-breakpoint
-- Créditos: usuários só registram consumo (débito); concessões e ajustes são do sistema.
CREATE POLICY credit_ledger_insert ON credit_ledger FOR INSERT TO app_user
  WITH CHECK (app.can_write(workspace_id) AND reason = 'usage' AND delta <= 0);
