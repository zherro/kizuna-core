-- plugins/services/0020_service_addresses_privacy.sql
-- Privacidade do endereço do anúncio (E-38, decisão do dono em 17/12/2026; fecha B-05/L5).
--
-- Antes: `sa_public_read` dava SELECT em TODAS as colunas de `service_addresses` (CEP, rua, número,
-- lat/lng) a qualquer anúncio ativo, para `anon` e para qualquer usuário logado. A tela até
-- escondia, mas a API devolvia tudo.
--
-- Agora:
--   1. A tabela deixa de ser pública. `anon` perde o SELECT; `auth_user` só lê o endereço dos
--      PRÓPRIOS anúncios (`sa_owner_write`) ou, com `services.moderate`, de todos (`sa_moderator_*`).
--   2. `service_addresses.show_exact` (padrão false): "mostrar o endereço exato" — escolha do dono
--      do anúncio, que só vale para o tipo "lugar de atendimento" (`services.service_location =
--      'no_estabelecimento'`: loja, espaço de eventos). Os outros tipos (casa do cliente, remoto,
--      sem tipo) nunca mostram CEP, rua, número, ponto nem mapa, não importa o valor da coluna.
--   3. A leitura pública passa pela view `public.service_addresses_public`, que aplica a regra
--      NO BANCO: sem o direito de mostrar, devolve só cidade, UF, IBGE e bairro (CEP, rua, número,
--      complemento, nome do local, lat/lng e place_id saem nulos). Só anúncio ativo e publicado.
--
-- Anúncios que já existiam como "lugar de atendimento" continuam mostrando o endereço (já eram
-- públicos por desenho: casa de festa, cinema, loja). O backfill roda UMA vez, junto com a criação
-- da coluna, e nunca reabilita quem desligou depois. Para fechar todos de uma vez:
--   UPDATE public.service_addresses SET show_exact = false;
--
-- Idempotente.

-- =========================================================================
-- 1) Coluna `show_exact` (+ backfill único)
-- =========================================================================
DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'service_addresses' AND column_name = 'show_exact'
  ) THEN
    ALTER TABLE public.service_addresses ADD COLUMN show_exact boolean NOT NULL DEFAULT false;

    UPDATE public.service_addresses a
       SET show_exact = true
      FROM public.services s
     WHERE s.id = a.service_id
       AND s.service_location = 'no_estabelecimento';
  END IF;
END
$do$;

-- =========================================================================
-- 2) Fecha a leitura pública da tabela
-- =========================================================================
DROP POLICY IF EXISTS sa_public_read ON public.service_addresses;
REVOKE ALL ON TABLE public.service_addresses FROM anon;

-- Dono e moderação leem a tabela inteira (sa_owner_write FOR ALL, sa_moderator_read/write).
-- `auth_user` mantém os GRANTs da 0003; sem `sa_public_read`, só enxerga o que essas policies dão.

-- =========================================================================
-- 3) Leitura pública: view que aplica a regra
-- =========================================================================
-- View SEM security_invoker de propósito: roda com os direitos do dono (que ignora RLS) e é ela
-- quem filtra linha e coluna. Não inclui `place_id`, `created_by` nem `tenant_id`.
CREATE OR REPLACE VIEW public.service_addresses_public AS
SELECT
  a.id,
  a.service_id,
  CASE WHEN x.exact THEN a.label        END AS label,
  CASE WHEN x.exact THEN a.zip_code     END AS zip_code,
  CASE WHEN x.exact THEN a.street       END AS street,
  CASE WHEN x.exact THEN a.number       END AS number,
  CASE WHEN x.exact THEN a.complement   END AS complement,
  a.neighborhood,
  a.city,
  a.state,
  a.city_ibge,
  CASE WHEN x.exact THEN a.latitude     END AS latitude,
  CASE WHEN x.exact THEN a.longitude    END AS longitude,
  a.is_primary,
  a.active,
  x.exact AS show_exact,
  a.created_at,
  a.updated_at
FROM public.service_addresses a
JOIN public.services s ON s.id = a.service_id
CROSS JOIN LATERAL (
  SELECT (s.service_location = 'no_estabelecimento' AND a.show_exact) AS exact
) x
WHERE a.active
  AND s.active
  AND s.status = 'active';

COMMENT ON VIEW public.service_addresses_public IS
  'Leitura PÚBLICA dos endereços de anúncio ativo. Rua, número, CEP, nome do local e ponto só saem '
  'para service_location = no_estabelecimento com show_exact = true; nos demais, só cidade/UF/IBGE/bairro.';

REVOKE ALL ON TABLE public.service_addresses_public FROM PUBLIC;
GRANT SELECT ON TABLE public.service_addresses_public TO anon, auth_user;

-- =========================================================================
-- 4) Registro do plugin
-- =========================================================================
INSERT INTO auth.plugin_registry (name, version)
VALUES ('services', '1.11.0')
ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version;

NOTIFY pgrst, 'reload schema';
