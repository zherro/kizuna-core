-- plugins/reviews/0002_review_domains.sql
-- Plugin reviews v1.1.0 — domínios plugáveis + "só avalia quem contratou".
--
-- Antes (0001): fn_review_create era SECURITY INVOKER, aceitava só `domain = 'service'` e barrava
-- apenas o dono do anúncio — qualquer conta logada publicava nota em qualquer anúncio.
--
-- Agora:
--   * `review_domain (domain, validator regprocedure)`: registro de domínios. O projeto consumidor
--     registra os seus com `fn_review_domain_register(domain, 'schema.fn(text,uuid)')`.
--     Contrato do validador: `(p_reference_id text, p_user uuid) RETURNS TABLE (tenant_id uuid,
--     owner_id uuid)` — devolve UMA linha quando `p_user` pode avaliar aquela referência (com o
--     tenant e o dono da coisa avaliada) e NENHUMA quando não pode. Deve ser SECURITY DEFINER e
--     sem EXECUTE para anon/auth_user (só fn_review_create o chama).
--   * domínio `service` registrado aqui com `fn_review_validate_service`: só o cliente de um
--     `pedido` (plugin pedidos) com esse anúncio em `pedido_servico.status = 'concluido'` (que só o
--     prestador marca). Sem o plugin pedidos, ninguém avalia anúncio (fail-closed) — o projeto
--     registra outro validador para `service` se tiver outro jeito de provar a contratação.
--   * `reviews.owner_id`: quem foi avaliado (o prestador), gravado pela RPC a partir do validador.
--     Permite nota agregada por pessoa em todos os domínios e a "solicitar revisão" genérica.
--   * fn_review_create vira SECURITY DEFINER e passa a ser o ÚNICO caminho de escrita: INSERT em
--     reviews/review_tag_links sai do auth_user; UPDATE do autor fica só em (rating, comment).
--   * fn_review_eligibility(domain, reference_id): a tela pergunta "posso avaliar? já avaliei?".
--
-- Idempotente. Depende só do 0001 (services/pedidos são lidos por SQL dinâmico, com to_regclass,
-- porque este plugin é aplicado antes deles).

-- =============================================================================================
-- 1) Registro de domínios
-- =============================================================================================
CREATE TABLE IF NOT EXISTS public.review_domain (
  domain      text PRIMARY KEY,
  validator   regprocedure NOT NULL,
  label       text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Ninguém lê pela API: só as funções SECURITY DEFINER do plugin.
ALTER TABLE public.review_domain ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.review_domain FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.review_domain FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auth_user') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.review_domain FROM auth_user';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_review_domain_touch_updated_at ON public.review_domain;
CREATE TRIGGER trg_review_domain_touch_updated_at BEFORE UPDATE ON public.review_domain
FOR EACH ROW EXECUTE FUNCTION public.fn_reviews_touch_updated_at();

-- Registra (ou troca) o validador de um domínio, conferindo o contrato da função.
-- Só para migrations (dono do banco): sem EXECUTE para anon/auth_user.
CREATE OR REPLACE FUNCTION public.fn_review_domain_register(
  p_domain    text,
  p_validator regprocedure,
  p_label     text DEFAULT NULL
)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_args   text;
  v_nargs  integer;
  v_a0     oid;
  v_a1     oid;
  v_result text;
  v_retset boolean;
BEGIN
  IF btrim(COALESCE(p_domain, '')) = '' THEN
    RAISE EXCEPTION 'review_domain: domínio vazio.';
  END IF;

  SELECT pg_get_function_identity_arguments(p.oid), p.pronargs, p.proargtypes[0], p.proargtypes[1],
         pg_get_function_result(p.oid), p.proretset
    INTO v_args, v_nargs, v_a0, v_a1, v_result, v_retset
    FROM pg_proc p
   WHERE p.oid = p_validator;

  IF v_nargs <> 2 OR v_a0 <> 'text'::regtype OR v_a1 <> 'uuid'::regtype
     OR NOT v_retset
     OR replace(v_result, ' ', '') <> 'TABLE(tenant_iduuid,owner_iduuid)' THEN
    RAISE EXCEPTION 'review_domain: o validador % precisa ser (text, uuid) RETURNS TABLE (tenant_id uuid, owner_id uuid); é (%) %',
      p_validator, v_args, v_result;
  END IF;

  INSERT INTO public.review_domain (domain, validator, label, active)
  VALUES (btrim(p_domain), p_validator, p_label, true)
  ON CONFLICT (domain) DO UPDATE
    SET validator = EXCLUDED.validator,
        label     = COALESCE(EXCLUDED.label, public.review_domain.label),
        active    = true;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review_domain_register(text, regprocedure, text) FROM PUBLIC;

-- =============================================================================================
-- 2) Quem foi avaliado
-- =============================================================================================
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(uid) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS reviews_owner ON public.reviews (owner_id, status) WHERE active;

-- Backfill das avaliações de anúncio (o plugin services pode ainda não existir num install novo).
DO $$
BEGIN
  IF to_regclass('public.services') IS NOT NULL THEN
    EXECUTE $q$
      UPDATE public.reviews r
         SET owner_id = COALESCE(s.created_by, t.owner_uid)
        FROM public.services s
        LEFT JOIN auth.tenants t ON t.uid = s.tenant_id
       WHERE r.domain = 'service'
         AND r.owner_id IS NULL
         AND r.reference_id ~ '^[0-9]{1,18}$'
         AND s.id = r.reference_id::bigint
    $q$;
  END IF;
END $$;

-- =============================================================================================
-- 3) Validador padrão do domínio `service` (anúncio): só quem contratou e teve o serviço feito
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.fn_review_validate_service(p_reference_id text, p_user uuid)
 RETURNS TABLE (tenant_id uuid, owner_id uuid)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_tenant uuid;
  v_owner  uuid;
  v_ok     boolean := false;
BEGIN
  IF p_user IS NULL OR p_reference_id IS NULL OR p_reference_id !~ '^[0-9]{1,18}$'
     OR to_regclass('public.services') IS NULL THEN
    RETURN;
  END IF;

  EXECUTE $q$
    SELECT s.tenant_id, COALESCE(s.created_by, t.owner_uid)
      FROM public.services s
      LEFT JOIN auth.tenants t ON t.uid = s.tenant_id
     WHERE s.id = $1 AND s.active
  $q$ INTO v_tenant, v_owner USING p_reference_id::bigint;

  IF v_tenant IS NULL OR v_owner IS NOT DISTINCT FROM p_user THEN
    RETURN;
  END IF;

  -- Prova da contratação: pedido (plugin pedidos) do usuário com este anúncio concluído pelo
  -- prestador (fn_pedido_servico_atualizar_status só deixa o prestador concluir).
  IF to_regclass('public.pedido_servico') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE $q$
    SELECT EXISTS (
      SELECT 1
        FROM public.pedido p
        JOIN public.pedido_servico ps ON ps.pedido_id = p.id
       WHERE p.cliente_id = $1
         AND p.prestador_id = $3
         AND ps.service_id = $2
         AND ps.status = 'concluido'
         AND p.active AND ps.active
    )
  $q$ INTO v_ok USING p_user, p_reference_id::bigint, v_owner;

  IF v_ok THEN
    tenant_id := v_tenant;
    owner_id  := v_owner;
    RETURN NEXT;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review_validate_service(text, uuid) FROM PUBLIC;

-- DO NOTHING: se o projeto trocou o validador de `service`, reaplicar o plugin não desfaz.
INSERT INTO public.review_domain (domain, validator, label)
VALUES ('service', 'public.fn_review_validate_service(text,uuid)'::regprocedure, 'Anúncio')
ON CONFLICT (domain) DO NOTHING;

-- =============================================================================================
-- 4) Resolução interna: chama o validador do domínio
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.fn_review__resolve(p_domain text, p_reference_id text, p_user uuid)
 RETURNS TABLE (known boolean, tenant_id uuid, owner_id uuid)
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_validator regprocedure;
  v_fn        text;
  v_tenant    uuid;
  v_owner     uuid;
BEGIN
  SELECT d.validator INTO v_validator
    FROM public.review_domain d
   WHERE d.domain = p_domain AND d.active;

  IF v_validator IS NULL THEN
    known := false;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT format('%I.%I', n.nspname, p.proname) INTO v_fn
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE p.oid = v_validator;

  EXECUTE format('SELECT v.tenant_id, v.owner_id FROM %s($1, $2) v LIMIT 1', v_fn)
    INTO v_tenant, v_owner
    USING p_reference_id, p_user;

  known     := true;
  tenant_id := v_tenant;
  owner_id  := v_owner;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review__resolve(text, text, uuid) FROM PUBLIC;

-- =============================================================================================
-- 5) fn_review_create — SECURITY DEFINER, o único caminho de escrita
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.fn_review_create(
  p_domain       text,
  p_reference_id text,
  p_rating       smallint,
  p_comment      text DEFAULT NULL,
  p_tag_ids      bigint[] DEFAULT '{}'
)
 RETURNS public.reviews
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_uid     uuid := auth.fun_auth_user_id();
  v_known   boolean;
  v_tenant  uuid;
  v_owner   uuid;
  v_status  text;
  v_author  text;
  v_review  public.reviews%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para avaliar.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Escolha de 1 a 5 estrelas.' USING ERRCODE = 'check_violation';
  END IF;

  SELECT r.known, r.tenant_id, r.owner_id INTO v_known, v_tenant, v_owner
    FROM public.fn_review__resolve(p_domain, p_reference_id, v_uid) r;

  IF NOT COALESCE(v_known, false) THEN
    RAISE EXCEPTION 'Este tipo de avaliação não está disponível.' USING ERRCODE = 'check_violation';
  END IF;

  IF v_owner IS NOT NULL AND v_owner = v_uid THEN
    RAISE EXCEPTION 'Você não pode avaliar o próprio serviço.' USING ERRCODE = 'check_violation';
  END IF;

  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'Só quem contratou e teve o serviço concluído pode avaliar.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF EXISTS (SELECT 1 FROM public.reviews r
              WHERE r.domain = p_domain AND r.reference_id = p_reference_id AND r.id_customer = v_uid) THEN
    RAISE EXCEPTION 'Você já avaliou este serviço. Obrigado!' USING ERRCODE = 'unique_violation';
  END IF;

  v_status := public.fn_review_default_status();

  -- Nome público: o nome da pessoa (a listagem mostra "Maria S."), o apelido só se não houver nome.
  SELECT COALESCE(NULLIF(btrim(ud.full_name), ''), NULLIF(btrim(ud.display_name), ''))
    INTO v_author
    FROM public.user_data ud
   WHERE (ud.uid = v_uid OR ud.user_id = v_uid) AND ud.active = true
   ORDER BY ud.created_at
   LIMIT 1;

  BEGIN
    INSERT INTO public.reviews
      (domain, reference_id, id_customer, tenant_id, owner_id, rating, comment, author_name, status)
    VALUES
      (p_domain, p_reference_id, v_uid, v_tenant, v_owner, p_rating,
       NULLIF(btrim(left(COALESCE(p_comment, ''), 1000)), ''), v_author, v_status)
    RETURNING * INTO v_review;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Você já avaliou este serviço. Obrigado!' USING ERRCODE = 'unique_violation';
  END;

  IF p_tag_ids IS NOT NULL AND array_length(p_tag_ids, 1) IS NOT NULL THEN
    INSERT INTO public.review_tag_links (review_id, tag_id, tag_slug_snapshot, tag_label_snapshot)
    SELECT v_review.id, t.id, t.slug, t.label
      FROM public.review_tags t
     WHERE t.id = ANY (p_tag_ids)
       AND t.active
       AND t.selectable
       AND (t.domain IS NULL OR t.domain = p_domain)
    ON CONFLICT (review_id, tag_slug_snapshot) DO NOTHING;
  END IF;

  RETURN v_review;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review_create(text, text, smallint, text, bigint[]) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.fn_review_create(text, text, smallint, text, bigint[]) FROM anon';
  END IF;
END $$;
GRANT EXECUTE ON FUNCTION public.fn_review_create(text, text, smallint, text, bigint[]) TO auth_user;

-- =============================================================================================
-- 6) fn_review_eligibility — "posso avaliar? já avaliei?" (para a tela decidir o botão)
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.fn_review_eligibility(p_domain text, p_reference_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_uid    uuid := auth.fun_auth_user_id();
  v_known  boolean;
  v_tenant uuid;
  v_owner  uuid;
  v_review public.reviews%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('can_review', false, 'reviewed', false, 'review_id', NULL, 'rating', NULL);
  END IF;

  SELECT * INTO v_review FROM public.reviews r
   WHERE r.domain = p_domain AND r.reference_id = p_reference_id AND r.id_customer = v_uid;
  IF FOUND THEN
    RETURN jsonb_build_object('can_review', false, 'reviewed', true,
                              'review_id', v_review.id, 'rating', v_review.rating);
  END IF;

  SELECT r.known, r.tenant_id, r.owner_id INTO v_known, v_tenant, v_owner
    FROM public.fn_review__resolve(p_domain, p_reference_id, v_uid) r;

  RETURN jsonb_build_object(
    'can_review', COALESCE(v_known, false) AND v_tenant IS NOT NULL AND v_owner IS DISTINCT FROM v_uid,
    'reviewed', false, 'review_id', NULL, 'rating', NULL);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review_eligibility(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_review_eligibility(text, text) TO auth_user;

-- =============================================================================================
-- 7) "Solicitar revisão": quem foi avaliado (owner_id), em qualquer domínio
-- =============================================================================================
CREATE OR REPLACE FUNCTION public.fn_review_moderation_request(
  p_review_id bigint,
  p_reason    text
)
 RETURNS public.review_moderation_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, auth, pg_temp
AS $function$
DECLARE
  v_uid     uuid := auth.fun_auth_user_id();
  v_review  public.reviews%ROWTYPE;
  v_request public.review_moderation_requests%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF btrim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'Descreva o motivo da solicitação.' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_review FROM public.reviews WHERE id = p_review_id;
  IF NOT FOUND OR v_review.owner_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Só quem foi avaliado pode pedir a revisão desta avaliação.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  BEGIN
    INSERT INTO public.review_moderation_requests (review_id, tenant_id, requester_user_id, reason, status)
    VALUES (p_review_id, v_review.tenant_id, v_uid, btrim(p_reason), 'pending')
    RETURNING * INTO v_request;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Já existe uma solicitação em análise para esta avaliação.' USING ERRCODE = 'unique_violation';
  END;

  RETURN v_request;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_review_moderation_request(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_review_moderation_request(bigint, text) TO auth_user;

-- =============================================================================================
-- 8) Escrita direta fechada: só as RPCs gravam
-- =============================================================================================
REVOKE INSERT ON TABLE public.reviews FROM auth_user;
REVOKE INSERT ON TABLE public.review_tag_links FROM auth_user;
-- O autor edita só nota e comentário (dentro da janela — policy reviews_update_auth). Status,
-- domínio, referência e identidade só mudam por fn_review_moderate (SECURITY DEFINER).
REVOKE UPDATE ON TABLE public.reviews FROM auth_user;
GRANT UPDATE (rating, comment) ON TABLE public.reviews TO auth_user;

INSERT INTO auth.plugin_registry (name, version)
VALUES ('reviews', '1.1.0')
ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version;

NOTIFY pgrst, 'reload schema';
