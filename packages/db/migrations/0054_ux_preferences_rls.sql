-- =====================================================================
-- Navegação global (Bloco 31): preferências de interface são do próprio usuário.
--  * Cada usuário lê e grava somente a própria linha, dentro de um workspace de que é membro.
--  * Personalização não altera identidade nem permissões: só dados de interface.
-- =====================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON user_preferences TO app_user;
--> statement-breakpoint
ALTER TABLE user_preferences ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY user_preferences_select ON user_preferences FOR SELECT TO app_user USING (user_id = app.current_user_id() AND app.is_member(workspace_id));
--> statement-breakpoint
CREATE POLICY user_preferences_insert ON user_preferences FOR INSERT TO app_user WITH CHECK (user_id = app.current_user_id() AND app.is_member(workspace_id));
--> statement-breakpoint
CREATE POLICY user_preferences_update ON user_preferences FOR UPDATE TO app_user USING (user_id = app.current_user_id()) WITH CHECK (user_id = app.current_user_id() AND app.is_member(workspace_id));
--> statement-breakpoint
CREATE POLICY user_preferences_delete ON user_preferences FOR DELETE TO app_user USING (user_id = app.current_user_id());
