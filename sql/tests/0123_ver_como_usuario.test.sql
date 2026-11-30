-- Smoke da 0123 (ver como usuário). Roda numa transação e desfaz tudo.
--   docker exec -i postgres_local psql -U myuser -d foco_total_db -v ON_ERROR_STOP=1 < kizuna-core/sql/tests/0123_ver_como_usuario.test.sql
BEGIN;

CREATE TEMP TABLE _t (k text PRIMARY KEY, v text);

DO $$
DECLARE
  v_root uuid := gen_random_uuid();
  v_root2 uuid := gen_random_uuid();
  v_prest uuid := gen_random_uuid();
  v_outro uuid := gen_random_uuid();
  v_bloq uuid := gen_random_uuid();
  v_tenant uuid := gen_random_uuid();
  v_suf text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_uid uuid;
BEGIN
  INSERT INTO auth.users (uid, login, is_active, is_root) VALUES
    (v_root,  'tvc_root_'  || v_suf, true,  true),
    (v_root2, 'tvc_root2_' || v_suf, true,  true),
    (v_prest, 'tvc_prest_' || v_suf, true,  false),
    (v_outro, 'tvc_outro_' || v_suf, true,  false),
    (v_bloq,  'tvc_bloq_'  || v_suf, false, false);
  INSERT INTO auth.tenants (uid, owner_uid, name, type) VALUES (v_tenant, v_prest, 'tvc_t_' || v_suf, 'USER');
  INSERT INTO auth.user_roles (user_id, tenant_id, role_id) VALUES (v_prest, v_tenant, 2);
  INSERT INTO _t VALUES ('root', v_root::text), ('root2', v_root2::text), ('prest', v_prest::text),
    ('outro', v_outro::text), ('bloq', v_bloq::text), ('tenant', v_tenant::text);
END $$;

-- 1. início feliz
DO $$
DECLARE
  v_res jsonb;
  v_root uuid := (SELECT v::uuid FROM _t WHERE k = 'root');
  v_prest uuid := (SELECT v::uuid FROM _t WHERE k = 'prest');
BEGIN
  v_res := auth.fn_auth__ver_como_inicio(v_root, v_prest, '1.1.1.1', 'ua');
  ASSERT (v_res ->> 'user_uid')::uuid = v_prest, 'user_uid deve ser o alvo';
  ASSERT (v_res ->> 'is_root')::boolean = false, 'is_root deve ser false';
  ASSERT v_res ->> 'log_id' IS NOT NULL, 'log_id não nulo';
  ASSERT (SELECT count(*) FROM auth.impersonacao_log
          WHERE root_user_id = v_root AND alvo_user_id = v_prest AND ip = '1.1.1.1' AND user_agent = 'ua'
            AND alvo_tenant_id = (SELECT v::uuid FROM _t WHERE k = 'tenant')) = 1, 'deve criar 1 linha no log';
  INSERT INTO _t VALUES ('log_id', v_res ->> 'log_id');
END $$;

-- 2. erros
DO $$
DECLARE
  v_root uuid := (SELECT v::uuid FROM _t WHERE k = 'root');
  v_root2 uuid := (SELECT v::uuid FROM _t WHERE k = 'root2');
  v_prest uuid := (SELECT v::uuid FROM _t WHERE k = 'prest');
  v_outro uuid := (SELECT v::uuid FROM _t WHERE k = 'outro');
  v_bloq uuid := (SELECT v::uuid FROM _t WHERE k = 'bloq');
  v_msg text;
BEGIN
  BEGIN PERFORM auth.fn_auth__ver_como_inicio(v_prest, v_outro, NULL, NULL); v_msg := NULL;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  ASSERT v_msg = 'Só root pode ver como outro usuário.', 'não-root: ' || coalesce(v_msg, 'sem erro');

  BEGIN PERFORM auth.fn_auth__ver_como_inicio(v_root, v_root, NULL, NULL); v_msg := NULL;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  ASSERT v_msg = 'Não dá para ver como você mesmo.', 'self: ' || coalesce(v_msg, 'sem erro');

  BEGIN PERFORM auth.fn_auth__ver_como_inicio(v_root, v_root2, NULL, NULL); v_msg := NULL;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  ASSERT v_msg = 'Não dá para ver como outro root.', 'outro root: ' || coalesce(v_msg, 'sem erro');

  BEGIN PERFORM auth.fn_auth__ver_como_inicio(v_root, v_bloq, NULL, NULL); v_msg := NULL;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  ASSERT v_msg = 'Conta não encontrada ou bloqueada.', 'bloqueado: ' || coalesce(v_msg, 'sem erro');

  BEGIN PERFORM auth.fn_auth__ver_como_inicio(v_root, gen_random_uuid(), NULL, NULL); v_msg := NULL;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM; END;
  ASSERT v_msg = 'Conta não encontrada ou bloqueada.', 'inexistente: ' || coalesce(v_msg, 'sem erro');
END $$;

-- 3. fim idempotente
DO $$
DECLARE
  v_log uuid := (SELECT v::uuid FROM _t WHERE k = 'log_id');
  v_fim1 timestamptz;
  v_fim2 timestamptz;
BEGIN
  PERFORM auth.fn_auth__ver_como_fim(v_log, 'sair');
  SELECT fim INTO v_fim1 FROM auth.impersonacao_log WHERE id = v_log;
  ASSERT v_fim1 IS NOT NULL, 'fim preenchido';
  PERFORM pg_sleep(0.01);
  PERFORM auth.fn_auth__ver_como_fim(v_log, 'logout');
  SELECT fim INTO v_fim2 FROM auth.impersonacao_log WHERE id = v_log;
  ASSERT v_fim2 = v_fim1, 'fim não muda na segunda chamada';
  ASSERT (SELECT fim_motivo FROM auth.impersonacao_log WHERE id = v_log) = 'sair', 'motivo continua sair';
END $$;

-- 4. session_status com e sem toque
DO $$
DECLARE
  v_prest uuid := (SELECT v::uuid FROM _t WHERE k = 'prest');
  v_old timestamptz := now() - interval '1 hour';
  v_after timestamptz;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  UPDATE auth.users SET last_seen_at = v_old WHERE uid = v_prest;

  PERFORM auth.fn_auth__session_status(v_prest, false);
  SELECT last_seen_at INTO v_after FROM auth.users WHERE uid = v_prest;
  ASSERT v_after = v_old, 'p_touch=false não grava last_seen_at';

  PERFORM auth.fn_auth__session_status(v_prest);
  SELECT last_seen_at INTO v_after FROM auth.users WHERE uid = v_prest;
  ASSERT v_after > v_old, 'default grava last_seen_at';
END $$;

ROLLBACK;
