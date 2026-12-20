-- 0123 — "Ver como usuário" (impersonação só leitura, para o suporte root).
--
--   * auth.impersonacao_log: trilha de auditoria (quem viu quem, quando, de onde, por quê acabou).
--   * auth.fn_auth__ver_como_inicio / _fim: só service_role (o servidor do app). O início devolve o
--     mesmo resultado do login do alvo + log_id; o fim carimba o log uma única vez.
--   * auth.fn_auth__session_status ganha p_touch: a visão como outro usuário não pode atualizar o
--     "último acesso" (last_seen_at) do alvo.
--
-- Idempotente (IF NOT EXISTS / CREATE OR REPLACE / DROP FUNCTION IF EXISTS).

-- ---------------------------------------------------------------------------------------------
-- 1. Log de impersonação
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth.impersonacao_log (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  root_user_id   uuid        NOT NULL,
  alvo_user_id   uuid        NOT NULL,
  alvo_tenant_id uuid,
  inicio         timestamptz NOT NULL DEFAULT now(),
  fim            timestamptz,
  fim_motivo     text        CHECK (fim_motivo IN ('sair', 'logout', 'expirou')),
  ip             text,
  user_agent     text
);

COMMENT ON TABLE auth.impersonacao_log IS
  'Auditoria do "ver como usuário". Escrita/leitura só pelas RPCs fn_auth__ver_como_* (service_role); sem policy para auth_user/anon.';

CREATE INDEX IF NOT EXISTS impersonacao_log_root_idx ON auth.impersonacao_log (root_user_id, inicio DESC);
CREATE INDEX IF NOT EXISTS impersonacao_log_alvo_idx ON auth.impersonacao_log (alvo_user_id, inicio DESC);

ALTER TABLE auth.impersonacao_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth.impersonacao_log FROM PUBLIC, anon, auth_user;

-- ---------------------------------------------------------------------------------------------
-- 2. Início da visão
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.fn_auth__ver_como_inicio(
  p_root uuid,
  p_alvo uuid,
  p_ip text,
  p_user_agent text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_alvo_root boolean;
  v_alvo_active boolean;
  v_tenant uuid;
  v_log uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.uid = p_root AND u.is_root AND u.is_active IS TRUE) THEN
    RAISE EXCEPTION 'Só root pode ver como outro usuário.' USING ERRCODE = '42501';
  END IF;

  IF p_alvo = p_root THEN
    RAISE EXCEPTION 'Não dá para ver como você mesmo.' USING ERRCODE = '42501';
  END IF;

  SELECT u.is_root, u.is_active INTO v_alvo_root, v_alvo_active FROM auth.users u WHERE u.uid = p_alvo;
  IF NOT FOUND OR v_alvo_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Conta não encontrada ou bloqueada.' USING ERRCODE = '42501';
  END IF;
  IF v_alvo_root THEN
    RAISE EXCEPTION 'Não dá para ver como outro root.' USING ERRCODE = '42501';
  END IF;

  -- Mesma escolha de tenant do login (fun_auth__build_login_result).
  SELECT ur.tenant_id INTO v_tenant FROM auth.user_roles ur WHERE ur.user_id = p_alvo LIMIT 1;

  INSERT INTO auth.impersonacao_log (root_user_id, alvo_user_id, alvo_tenant_id, ip, user_agent)
  VALUES (p_root, p_alvo, v_tenant, p_ip, p_user_agent)
  RETURNING id INTO v_log;

  RETURN auth.fun_auth__build_login_result(p_alvo) || jsonb_build_object('log_id', v_log);
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__ver_como_inicio(uuid, uuid, text, text) FROM PUBLIC, anon, auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_auth__ver_como_inicio(uuid, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 3. Fim da visão (idempotente: só carimba uma vez)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.fn_auth__ver_como_fim(p_log_id uuid, p_motivo text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  UPDATE auth.impersonacao_log
     SET fim = now(), fim_motivo = p_motivo
   WHERE id = p_log_id AND fim IS NULL;
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__ver_como_fim(uuid, text) FROM PUBLIC, anon, auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_auth__ver_como_fim(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. session_status com p_touch (mesmo corpo da 0122; só o last_seen_at fica condicional)
-- ---------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS auth.fn_auth__session_status(uuid);

CREATE OR REPLACE FUNCTION auth.fn_auth__session_status(p_user uuid, p_touch boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_row record;
  v_global timestamptz;
BEGIN
  IF NOT auth.fn_auth__is_service() THEN
    RAISE EXCEPTION 'service only' USING ERRCODE = '42501';
  END IF;

  SELECT u.is_active, u.sessions_revoked_at, u.perms_changed_at, u.last_seen_at
    INTO v_row
  FROM auth.users u WHERE u.uid = p_user;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT s.perms_changed_at INTO v_global FROM auth.rbac_state s WHERE s.id;

  -- Último acesso: no máximo uma gravação a cada 10 min por usuário; p_touch=false (ver como
  -- usuário) nunca grava.
  IF p_touch
     AND v_row.is_active IS TRUE
     AND (v_row.last_seen_at IS NULL OR v_row.last_seen_at < now() - interval '10 minutes') THEN
    UPDATE auth.users SET last_seen_at = now() WHERE uid = p_user;
  END IF;

  RETURN jsonb_build_object(
    'is_active', v_row.is_active IS TRUE,
    'sessions_revoked_at', v_row.sessions_revoked_at,
    'perms_changed_at', GREATEST(v_row.perms_changed_at, v_global)
  );
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__session_status(uuid, boolean) FROM PUBLIC, anon, auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_auth__session_status(uuid, boolean) TO service_role;
