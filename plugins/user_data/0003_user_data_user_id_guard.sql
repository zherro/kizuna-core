-- plugins/user_data/0003_user_data_user_id_guard.sql
-- Fecha um buraco da RLS de `user_data` (0001): as políticas de INSERT e UPDATE conferiam só
-- `uid`, não `user_id`. Uma conta conseguia inserir (ou alterar) a PRÓPRIA linha com o
-- `user_id` de OUTRA conta que ainda não tinha perfil. Como `user_id` é UNIQUE e o app lê/grava
-- o perfil por `user_id`, a vítima passava a não enxergar a linha (o SELECT confere `uid`) e não
-- conseguia mais criar a dela (violação do índice único) — ficava sem perfil.
--
-- Correção: no `WITH CHECK` de INSERT e UPDATE, `user_id` também tem que ser o usuário da sessão.
-- Toda linha legítima já tem `uid = user_id` (o perfil é sempre da própria conta); funções
-- SECURITY DEFINER que criam perfil de outra conta (ex.: a empresa criando o funcionário) rodam
-- como dono da tabela e não passam pela RLS, então não mudam.
--
-- Idempotente: DROP POLICY IF EXISTS + CREATE.

DROP POLICY IF EXISTS user_data_insert_policy ON public.user_data;
CREATE POLICY user_data_insert_policy ON public.user_data FOR INSERT TO auth_user
WITH CHECK (uid = auth.fun_auth_user_id() AND user_id = auth.fun_auth_user_id());

DROP POLICY IF EXISTS user_data_update_policy ON public.user_data;
CREATE POLICY user_data_update_policy ON public.user_data FOR UPDATE TO auth_user
USING (uid = auth.fun_auth_user_id())
WITH CHECK (uid = auth.fun_auth_user_id() AND user_id = auth.fun_auth_user_id());
