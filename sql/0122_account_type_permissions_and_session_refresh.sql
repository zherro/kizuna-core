-- 0122_account_type_permissions_and_session_refresh.sql
-- Dois problemas da administração (teste ponta a ponta de um app consumidor, 2026-11-29):
--
-- 1) "Módulos por tipo de conta". Todo cadastro é ADMIN do próprio tenant, então tirar uma
--    permissão do papel tira de todo mundo ao mesmo tempo (cliente, prestador, empresa…). Agora há
--    uma matriz `auth.account_type_permissions` (tipo de conta × permissão → allowed). Uma linha
--    com `allowed = false` TIRA a permissão de todas as contas daquele tipo, por cima dos papéis e
--    dos overrides "allow" por usuário (como o deny por usuário: é subtraída por último). A matriz
--    só restringe: `allowed = true` (ou sem linha) deixa valer o que os papéis já dão — nunca
--    concede nada sozinha.
--    O tipo de conta vem de `auth.fn_auth__account_type(user, tenant)`: por padrão é o tipo do
--    tenant (USER, ADMIN, …) e ROOT para `is_root`. O projeto que separa tipos dentro do mesmo tenant
--    (ex.: cliente × prestador, os dois em tenant USER) cria `public.fn_app__account_type(uuid, uuid)
--    RETURNS text`; se ela existir e devolver algo, vale ela.
--
-- 2) Permissão e bloqueio "na hora". A sessão é um JWT de 7 dias com as permissões dentro: tirar
--    uma permissão só valia no próximo login. Agora toda mudança em role_grants / matriz por tipo
--    (global) e em user_roles / user_tenant_permissions (por usuário) grava um carimbo de tempo, e o
--    proxy do core (`createKizunaProxy`) relê as permissões da sessão quando o carimbo é mais novo
--    que ela (`auth.fn_auth__session_refresh`, só `service_role`). A mesma consulta
--    (`auth.fn_auth__session_status`) traz `is_active` / `sessions_revoked_at` e registra o último
--    acesso (`auth.users.last_seen_at`, no máximo uma gravação a cada 10 min por usuário).
--
-- Idempotente (IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS).

-- ---------------------------------------------------------------------------------------------
-- 1. Matriz tipo de conta × permissão
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth.account_type_permissions (
  account_type  text        NOT NULL CHECK (account_type = upper(account_type) AND account_type <> ''),
  permission_id bigint      NOT NULL REFERENCES auth.permissions(id) ON DELETE CASCADE,
  allowed       boolean     NOT NULL DEFAULT false,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid        REFERENCES auth.users(uid) ON DELETE SET NULL,
  PRIMARY KEY (account_type, permission_id)
);

COMMENT ON TABLE auth.account_type_permissions IS
  'Módulos por tipo de conta: allowed=false tira a permissão de todas as contas do tipo (aplicado por último em get_auth__effective_permissions). Escrita só por auth.fn_rbac__set_account_type_permissions (root).';

ALTER TABLE auth.account_type_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_type_permissions_select_root ON auth.account_type_permissions;
CREATE POLICY account_type_permissions_select_root ON auth.account_type_permissions
  FOR SELECT TO auth_user
  USING (COALESCE((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_root')::boolean, false));

REVOKE ALL ON auth.account_type_permissions FROM PUBLIC, anon;
GRANT SELECT ON auth.account_type_permissions TO auth_user;

-- Tipo de conta de um usuário num tenant. ROOT para is_root; depois o hook do projeto; senão o
-- tipo do tenant.
CREATE OR REPLACE FUNCTION auth.fn_auth__account_type(p_user uuid, p_tenant uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_type text;
BEGIN
  IF p_user IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE u.uid = p_user AND u.is_root) THEN
    RETURN 'ROOT';
  END IF;
  IF to_regprocedure('public.fn_app__account_type(uuid,uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.fn_app__account_type($1, $2)' INTO v_type USING p_user, p_tenant;
    IF NULLIF(btrim(coalesce(v_type, '')), '') IS NOT NULL THEN
      RETURN upper(btrim(v_type));
    END IF;
  END IF;
  SELECT upper(t.type) INTO v_type FROM auth.tenants t WHERE t.uid = p_tenant;
  RETURN COALESCE(v_type, 'USER');
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__account_type(uuid, uuid) FROM PUBLIC, anon, auth_user;

-- O que a matriz tira deste usuário/tenant (lida dentro de get_auth__effective_permissions, que
-- roda como quem chama — por isso SECURITY DEFINER aqui).
CREATE OR REPLACE FUNCTION auth.fn_auth__account_type_denies(p_user uuid, p_tenant uuid)
RETURNS TABLE (resource text, action text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  SELECT p.resource::text, p.action::text
  FROM auth.account_type_permissions atp
  JOIN auth.permissions p ON p.id = atp.permission_id
  WHERE atp.allowed = false
    -- Só de quem está na sessão (o login e o refresh gravam os claims antes): ninguém consulta o
    -- tipo de conta de outra pessoa por aqui.
    AND p_user = auth.fun_auth_user_id()
    AND atp.account_type = auth.fn_auth__account_type(p_user, p_tenant);
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__account_type_denies(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION auth.fn_auth__account_type_denies(uuid, uuid) TO anon, auth_user;

-- Mesmo corpo do 0106 + a matriz por tipo de conta somada aos denies por usuário.
CREATE OR REPLACE FUNCTION auth.get_auth__effective_permissions()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = auth, public
AS $function$
WITH ctx AS (
    SELECT
        auth.fun_auth_user_id()          AS uid,
        auth.fun_auth_current_tenant_id() AS tid
),
is_admin AS (
    SELECT EXISTS (
        SELECT 1
        FROM auth.user_roles ur, ctx
        WHERE ur.user_id = ctx.uid
          AND ur.tenant_id = ctx.tid
          AND ur.role_id = 2
    ) AS admin
),
role_id AS (
    SELECT ur.role_id
    FROM auth.user_roles ur, ctx
    WHERE ur.user_id = ctx.uid
      AND ur.tenant_id = ctx.tid
),
src AS (
    SELECT rp_t.resource, rp_t.permissions
    FROM auth.tenant_role_permissions rp_t, ctx, is_admin, role_id
    WHERE is_admin.admin = true
      AND rp_t.tenant_id = ctx.tid
      AND rp_t.role_id =  role_id.role_id

    UNION ALL

    SELECT rp_g.resource, rp_g.permissions
    FROM auth.role_permissions rp_g, role_id
    WHERE rp_g.role_id = role_id.role_id

    UNION ALL

    SELECT gp.resource, gp.permissions
    FROM auth.user_groups ug
    JOIN auth.group_permissions gp
      ON gp.tenant_id = ug.tenant_id
     AND gp.group_id  = ug.group_id,
         ctx
    WHERE ug.user_id  = ctx.uid
      AND ug.tenant_id = ctx.tid

    UNION ALL

    SELECT p.resource, jsonb_build_object(p.action, true) AS permissions
    FROM auth.role_grants rg
    JOIN auth.permissions p ON p.id = rg.permission_id
    JOIN role_id ON role_id.role_id = rg.role_id

    UNION ALL

    SELECT p.resource, jsonb_build_object(p.action, true) AS permissions
    FROM auth.user_tenant_permissions utp
    JOIN auth.permissions p ON p.id = utp.permission_id, ctx
    WHERE utp.user_id = ctx.uid
      AND utp.tenant_id = ctx.tid
      AND utp.effect = 'allow'
),
flat AS (
    SELECT
        resource,
        key AS action,
        (perm ->> key)::boolean AS allowed
    FROM src AS s(resource, perm),
         LATERAL jsonb_object_keys(perm) AS key
),
agg AS (
    SELECT
        resource,
        action,
        bool_or(allowed) AS allowed
    FROM flat
    GROUP BY resource, action
),
-- Denies por usuário (0106) + o que a matriz por tipo de conta tira (0122). Subtraídos por último:
-- vencem qualquer allow.
denies AS (
    SELECT p.resource, p.action
    FROM auth.user_tenant_permissions utp
    JOIN auth.permissions p ON p.id = utp.permission_id, ctx
    WHERE utp.user_id = ctx.uid
      AND utp.tenant_id = ctx.tid
      AND utp.effect = 'deny'

    UNION

    SELECT d.resource, d.action
    FROM ctx, LATERAL auth.fn_auth__account_type_denies(ctx.uid, ctx.tid) d
),
agg_with_denies AS (
    SELECT
        a.resource,
        a.action,
        (a.allowed AND NOT EXISTS (
            SELECT 1 FROM denies d WHERE d.resource = a.resource AND d.action = a.action
        )) AS allowed
    FROM agg a

    UNION ALL

    SELECT d.resource, d.action, false AS allowed
    FROM denies d
    WHERE NOT EXISTS (SELECT 1 FROM agg a2 WHERE a2.resource = d.resource AND a2.action = d.action)
),
by_resource AS (
    SELECT
        resource,
        jsonb_object_agg(action, allowed) AS perms
    FROM agg_with_denies
    GROUP BY resource
)
SELECT COALESCE(
               jsonb_object_agg(resource, perms),
               '{}'::jsonb
       )
FROM by_resource;
$function$;

GRANT EXECUTE ON FUNCTION auth.get_auth__effective_permissions() TO anon, auth_user;

-- ---------------------------------------------------------------------------------------------
-- 2. Carimbos "as permissões mudaram" + último acesso
-- ---------------------------------------------------------------------------------------------
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS perms_changed_at timestamptz;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;

CREATE TABLE IF NOT EXISTS auth.rbac_state (
  id               boolean     PRIMARY KEY DEFAULT true CHECK (id),
  perms_changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO auth.rbac_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE auth.rbac_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth.rbac_state FROM PUBLIC, anon, auth_user;

-- Mudança que vale para muita gente (perfil, matriz por tipo): carimbo global.
CREATE OR REPLACE FUNCTION auth.tg_rbac__perms_changed_global()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  UPDATE auth.rbac_state SET perms_changed_at = clock_timestamp() WHERE id;
  RETURN NULL;
END;
$$;

-- Mudança de um usuário (papel no tenant, override): carimbo só dele.
CREATE OR REPLACE FUNCTION auth.tg_rbac__perms_changed_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE auth.users SET perms_changed_at = clock_timestamp() WHERE uid = NEW.user_id;
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    UPDATE auth.users SET perms_changed_at = clock_timestamp() WHERE uid = OLD.user_id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION auth.tg_rbac__perms_changed_global() FROM PUBLIC, anon, auth_user;
REVOKE ALL ON FUNCTION auth.tg_rbac__perms_changed_user() FROM PUBLIC, anon, auth_user;

DROP TRIGGER IF EXISTS trg_role_grants_perms_changed ON auth.role_grants;
CREATE TRIGGER trg_role_grants_perms_changed
  AFTER INSERT OR UPDATE OR DELETE ON auth.role_grants
  FOR EACH STATEMENT EXECUTE FUNCTION auth.tg_rbac__perms_changed_global();

DROP TRIGGER IF EXISTS trg_account_type_permissions_changed ON auth.account_type_permissions;
CREATE TRIGGER trg_account_type_permissions_changed
  AFTER INSERT OR UPDATE OR DELETE ON auth.account_type_permissions
  FOR EACH STATEMENT EXECUTE FUNCTION auth.tg_rbac__perms_changed_global();

DROP TRIGGER IF EXISTS trg_user_roles_perms_changed ON auth.user_roles;
CREATE TRIGGER trg_user_roles_perms_changed
  AFTER INSERT OR UPDATE OR DELETE ON auth.user_roles
  FOR EACH ROW EXECUTE FUNCTION auth.tg_rbac__perms_changed_user();

DROP TRIGGER IF EXISTS trg_user_tenant_permissions_perms_changed ON auth.user_tenant_permissions;
CREATE TRIGGER trg_user_tenant_permissions_perms_changed
  AFTER INSERT OR UPDATE OR DELETE ON auth.user_tenant_permissions
  FOR EACH ROW EXECUTE FUNCTION auth.tg_rbac__perms_changed_user();

-- ---------------------------------------------------------------------------------------------
-- 3. Estado da sessão e releitura das permissões (só o servidor, JWT service_role)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.fn_auth__is_service()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  -- Dentro de SECURITY DEFINER o current_user é o dono; o que diz quem chamou é o claim do JWT
  -- (o EXECUTE das RPCs de serviço já é só do service_role — isto é a segunda trava).
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role';
$$;

-- { is_active, sessions_revoked_at, perms_changed_at } — perms_changed_at = o mais novo entre o
-- carimbo do usuário e o global. NULL = usuário não existe.
CREATE OR REPLACE FUNCTION auth.fn_auth__session_status(p_user uuid)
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

  -- Último acesso: no máximo uma gravação a cada 10 min por usuário.
  IF v_row.is_active IS TRUE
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

REVOKE ALL ON FUNCTION auth.fn_auth__session_status(uuid) FROM PUBLIC, anon, auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_auth__session_status(uuid) TO service_role;

-- Permissões atuais do usuário no tenant da sessão (mesmo cálculo do login). NULL = conta inativa,
-- inexistente ou fora do tenant (o proxy trata como sessão revogada).
CREATE OR REPLACE FUNCTION auth.fn_auth__session_refresh(p_user uuid, p_tenant uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_is_root boolean;
  v_active boolean;
  v_tenant_type text;
  v_perms jsonb;
BEGIN
  IF NOT auth.fn_auth__is_service() THEN
    RAISE EXCEPTION 'service only' USING ERRCODE = '42501';
  END IF;

  SELECT u.is_root, u.is_active INTO v_is_root, v_active FROM auth.users u WHERE u.uid = p_user;
  IF v_active IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  IF NOT COALESCE(v_is_root, false)
     AND NOT EXISTS (SELECT 1 FROM auth.user_roles ur WHERE ur.user_id = p_user AND ur.tenant_id = p_tenant) THEN
    RETURN NULL;
  END IF;

  SELECT t.type INTO v_tenant_type FROM auth.tenants t WHERE t.uid = p_tenant;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'user_id', p_user::text,
      'tenant_id', p_tenant::text,
      'tenant_type', v_tenant_type,
      'is_root', COALESCE(v_is_root, false)
    )::text,
    true
  );

  SELECT auth.get_auth__effective_permissions() INTO v_perms;

  RETURN jsonb_build_object(
    'tenant_type', v_tenant_type,
    'is_root', COALESCE(v_is_root, false),
    'perms', COALESCE(v_perms, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_auth__session_refresh(uuid, uuid) FROM PUBLIC, anon, auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_auth__session_refresh(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------------------------
-- 4. RPCs da tela "Módulos por tipo de conta" (root)
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.fn_rbac__is_root_now()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  -- Confere no banco (não só no JWT): root rebaixado não age com a sessão antiga.
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.uid = auth.fun_auth_user_id() AND u.is_root AND u.is_active IS TRUE
  );
$$;

REVOKE ALL ON FUNCTION auth.fn_rbac__is_root_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION auth.fn_rbac__is_root_now() TO auth_user;

-- Liga/desliga um conjunto de permissões (um "módulo") para um tipo de conta. allowed=true apaga
-- as linhas (volta a valer o papel); false grava a restrição. Devolve quantas contas ativas são
-- desse tipo (para a tela confirmar "isto tira X de N contas").
CREATE OR REPLACE FUNCTION auth.fn_rbac__set_account_type_permissions(
  p_account_type text,
  p_permission_ids bigint[],
  p_allowed boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_type text := upper(btrim(coalesce(p_account_type, '')));
  v_me uuid := auth.fun_auth_user_id();
BEGIN
  IF NOT auth.fn_rbac__is_root_now() THEN
    RAISE EXCEPTION 'Só o root muda os módulos por tipo de conta.' USING ERRCODE = '42501';
  END IF;
  IF v_type = '' OR v_type = 'ROOT' THEN
    RAISE EXCEPTION 'Tipo de conta inválido.' USING ERRCODE = '22023';
  END IF;
  IF p_permission_ids IS NULL OR cardinality(p_permission_ids) = 0 THEN
    RAISE EXCEPTION 'Informe as permissões do módulo.' USING ERRCODE = '22023';
  END IF;

  IF p_allowed THEN
    DELETE FROM auth.account_type_permissions
     WHERE account_type = v_type AND permission_id = ANY (p_permission_ids);
  ELSE
    INSERT INTO auth.account_type_permissions (account_type, permission_id, allowed, updated_at, updated_by)
    SELECT v_type, p.id, false, now(), v_me
      FROM auth.permissions p WHERE p.id = ANY (p_permission_ids)
    ON CONFLICT (account_type, permission_id)
      DO UPDATE SET allowed = false, updated_at = now(), updated_by = v_me;
  END IF;

  RETURN (
    SELECT count(*)::integer FROM auth.fn_rbac__account_type_users() x WHERE x.account_type = v_type
  );
END;
$$;

-- Tipo de conta de cada usuário ativo (no tenant "principal": o que ele é dono, senão o primeiro).
-- Interna (sem GRANT): base das contagens.
CREATE OR REPLACE FUNCTION auth.fn_rbac__account_type_users()
RETURNS TABLE (user_id uuid, tenant_id uuid, account_type text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  WITH principal AS (
    SELECT DISTINCT ON (ur.user_id) ur.user_id, ur.tenant_id
    FROM auth.user_roles ur
    JOIN auth.users u ON u.uid = ur.user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL
    LEFT JOIN auth.tenants t ON t.uid = ur.tenant_id
    ORDER BY ur.user_id, (t.owner_uid = ur.user_id) DESC NULLS LAST, t.created_at
  )
  SELECT p.user_id, p.tenant_id, auth.fn_auth__account_type(p.user_id, p.tenant_id)
  FROM principal p;
$$;

REVOKE ALL ON FUNCTION auth.fn_rbac__account_type_users() FROM PUBLIC, anon, auth_user;

CREATE OR REPLACE FUNCTION auth.fn_rbac__account_type_overview()
RETURNS TABLE (account_type text, users bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
BEGIN
  IF NOT auth.fn_rbac__is_root_now() THEN
    RAISE EXCEPTION 'Só o root vê os tipos de conta.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.account_type, count(*)::bigint FROM auth.fn_rbac__account_type_users() x GROUP BY 1;
END;
$$;

REVOKE ALL ON FUNCTION auth.fn_rbac__set_account_type_permissions(text, bigint[], boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION auth.fn_rbac__account_type_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION auth.fn_rbac__set_account_type_permissions(text, bigint[], boolean) TO auth_user;
GRANT EXECUTE ON FUNCTION auth.fn_rbac__account_type_overview() TO auth_user;

NOTIFY pgrst, 'reload schema';
