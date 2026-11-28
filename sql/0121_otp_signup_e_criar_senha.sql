-- sql/0121_otp_signup_e_criar_senha.sql
-- Duas peças pequenas para contas que não nascem de e-mail + senha:
--
-- 1. Código no celular com o propósito `signup`: prova que a pessoa tem aquele celular ANTES de
--    criar uma conta que NÃO entra pelo celular (ex.: conta de empresa com login = CNPJ). Diferente
--    de `login` (acha/cria a conta pelo telefone) e de `verify_phone` (liga o telefone à conta
--    logada, e o telefone é único em auth.users): aqui só consome o desafio e devolve ok. Quem
--    chama (o servidor do projeto) cria a conta na mesma requisição.
-- 2. Criar/trocar senha da conta logada (`fun_auth__set_password`) + saber se ela tem senha
--    (`fun_auth__has_password`). Conta criada pelo celular, Google ou pelo cadastro de empresa
--    nasce sem senha; antes só havia "redefinir senha" por e-mail.
--
-- Aditivo + idempotente.

-- 1. Propósito `signup` -------------------------------------------------------------------------

ALTER TABLE auth.otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;
ALTER TABLE auth.otp_challenges
  ADD CONSTRAINT otp_challenges_purpose_check
  CHECK (purpose IN ('login', 'verify_phone', 'signup'));

/*
 * Igual ao 0114, mais o ramo `signup`:
 *   signup → { ok: true, phone } — nenhuma conta é criada nem alterada.
 */
CREATE OR REPLACE FUNCTION auth.fun_auth__otp_verify(
  p_phone text,
  p_purpose text,
  p_code_hash text,
  p_user_uid uuid DEFAULT NULL,
  p_max_attempts integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  c auth.otp_challenges%ROWTYPE;
  v_user uuid;
  v_active boolean;
  v_created boolean := false;
BEGIN
  PERFORM auth.fun_auth__otp_assert_purpose();

  SELECT * INTO c
  FROM auth.otp_challenges
  WHERE phone = p_phone
    AND purpose = p_purpose
    AND consumed_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF c.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF c.expires_at <= now() THEN
    UPDATE auth.otp_challenges SET consumed_at = now() WHERE id = c.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'expired');
  END IF;

  IF p_purpose = 'verify_phone' AND c.user_uid IS DISTINCT FROM p_user_uid THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  IF c.code_hash IS DISTINCT FROM p_code_hash THEN
    UPDATE auth.otp_challenges
       SET attempts = attempts + 1,
           consumed_at = CASE WHEN attempts + 1 >= GREATEST(1, p_max_attempts) THEN now() END
     WHERE id = c.id;
    IF c.attempts + 1 >= GREATEST(1, p_max_attempts) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
    END IF;
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid');
  END IF;

  UPDATE auth.otp_challenges SET consumed_at = now() WHERE id = c.id;

  IF p_purpose = 'signup' THEN
    RETURN jsonb_build_object('ok', true, 'phone', p_phone);
  END IF;

  IF p_purpose = 'verify_phone' THEN
    IF EXISTS (SELECT 1 FROM auth.users WHERE phone = p_phone AND uid <> c.user_uid) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'phone_in_use');
    END IF;
    UPDATE auth.users
       SET phone = p_phone, phone_verified_at = now()
     WHERE uid = c.user_uid;
    RETURN jsonb_build_object('ok', true, 'user_uid', c.user_uid::text);
  END IF;

  -- login: conta pelo telefone; senão conta nova sem email/senha (login = telefone).
  SELECT u.uid INTO v_user
  FROM auth.users u
  WHERE u.phone = p_phone AND u.deleted_at IS NULL
  LIMIT 1;

  IF v_user IS NULL THEN
    v_user := auth.fun_auth__create_passwordless_user(p_phone, false);
    v_created := true;
  END IF;

  UPDATE auth.users
     SET phone = p_phone, phone_verified_at = COALESCE(phone_verified_at, now())
   WHERE uid = v_user;

  SELECT u.is_active INTO v_active FROM auth.users u WHERE u.uid = v_user;
  IF NOT COALESCE(v_active, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'blocked');
  END IF;

  RETURN jsonb_build_object('ok', true, 'created', v_created)
    || auth.fun_auth__build_login_result(v_user);
END;
$$;

REVOKE ALL ON FUNCTION auth.fun_auth__otp_verify(text, text, text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.fun_auth__otp_verify(text, text, text, uuid, integer) TO anon;

-- 2. Criar/trocar senha da conta logada ----------------------------------------------------------

/*
 * A conta logada (JWT de sessão) tem senha?
 */
CREATE OR REPLACE FUNCTION auth.fun_auth__has_password()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
  SELECT COALESCE(
    (SELECT u.password IS NOT NULL
       FROM auth.users u
      WHERE u.uid = auth.fun_auth_user_id() AND u.deleted_at IS NULL),
    false
  );
$$;

/*
 * Cria a senha (conta sem senha) ou troca (exige a senha atual). Tamanho mínimo é regra do
 * servidor (handler); aqui só um piso de segurança. Retorno: { ok, reason? }, sem lançar por
 * senha atual errada (o handler conta a falha no lockout).
 *   reason: 'no_session' | 'too_short' | 'current_required' | 'current_invalid'
 */
CREATE OR REPLACE FUNCTION auth.fun_auth__set_password(
  p_new text,
  p_current text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public
AS $$
DECLARE
  v_uid uuid := auth.fun_auth_user_id();
  v_hash text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_session');
  END IF;
  IF p_new IS NULL OR length(p_new) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_short');
  END IF;

  SELECT u.password INTO v_hash
  FROM auth.users u
  WHERE u.uid = v_uid AND u.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_session');
  END IF;

  IF v_hash IS NOT NULL THEN
    IF p_current IS NULL OR p_current = '' THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'current_required');
    END IF;
    IF auth.crypt(p_current, v_hash) IS DISTINCT FROM v_hash THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'current_invalid');
    END IF;
  END IF;

  UPDATE auth.users
     SET password = auth.crypt(p_new, auth.gen_salt('bf', 10))
   WHERE uid = v_uid;

  RETURN jsonb_build_object('ok', true, 'created', v_hash IS NULL);
END;
$$;

REVOKE ALL ON FUNCTION auth.fun_auth__has_password() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth.fun_auth__set_password(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth.fun_auth__has_password() TO auth_user;
GRANT EXECUTE ON FUNCTION auth.fun_auth__set_password(text, text) TO auth_user;

NOTIFY pgrst, 'reload schema';
