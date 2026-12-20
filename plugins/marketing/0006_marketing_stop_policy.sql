-- plugins/marketing/0006_marketing_stop_policy.sql
-- Segurança (20/12/2026): o anunciante conseguia recuperar o valor inteiro de um banner já exibido.
-- Idempotente. Sem funções.
--
-- Por quê: `ad_campaigns` tinha duas policies PERMISSIVAS de UPDATE — `ad_campaigns_stop` (0001, dono
-- para de amanhã em diante) e `ad_campaigns_refund_rejected` (0002, admin devolve tudo de banner
-- reprovado e nunca exibido). O Postgres junta os USING com OR e, SEPARADAMENTE, os WITH CHECK com OR.
-- O dono passava no USING da primeira e no WITH CHECK da segunda (`stopped_on = starts_on`); as
-- exigências de admin, reprovação e zero impressões ficavam só no USING da segunda e não eram
-- cobradas. Resultado: `PATCH {"stoppedOn": "<starts_on>"}` numa campanha que rodou 29 de 30 dias
-- zerava o custo e devolvia o saldo inteiro.
--
-- Agora:
--   1) UMA policy de UPDATE, com cada caminho completo (quem + o quê) dentro do WITH CHECK;
--   2) uma policy RESTRITIVA (vale junto com qualquer permissiva, inclusive as que vierem depois):
--      parar nunca devolve dia que já começou, salvo a devolução do banner reprovado e nunca exibido.
-- O comportamento legítimo não muda: o dono (ou `marketing.manage`) para a partir de amanhã (ou do
-- início, se a campanha ainda não começou); o admin (`marketing.manage` ou `ads.manage`) devolve tudo
-- de banner reprovado, fora do ar e sem impressão.

DROP POLICY IF EXISTS ad_campaigns_refund_rejected ON public.ad_campaigns;
DROP POLICY IF EXISTS ad_campaigns_stop ON public.ad_campaigns;
CREATE POLICY ad_campaigns_stop ON public.ad_campaigns FOR UPDATE TO auth_user
USING (
  stopped_on IS NULL
  AND (tenant_id = auth.fun_auth_current_tenant_id()
       OR auth.fun_auth_has_perm('marketing', 'manage')
       OR auth.fun_auth_has_perm('ads', 'manage'))
)
WITH CHECK (
  -- parar: dono ou marketing.manage, de amanhã (ou do início) até o dia seguinte ao fim
  (
    (tenant_id = auth.fun_auth_current_tenant_id() OR auth.fun_auth_has_perm('marketing', 'manage'))
    AND stopped_on IS NOT NULL
    AND stopped_on >= GREATEST(starts_on, CURRENT_DATE + 1)
    AND stopped_on <= ends_on + 1
  )
  OR
  -- devolver tudo: só admin, banner reprovado, fora do ar e nunca exibido
  (
    stopped_on = starts_on
    AND (auth.fun_auth_has_perm('marketing', 'manage') OR auth.fun_auth_has_perm('ads', 'manage'))
    AND EXISTS (SELECT 1 FROM public.ad_creative_reviews r
                 WHERE r.creative_id = ad_campaigns.creative_id AND r.status = 'rejected')
    AND EXISTS (SELECT 1 FROM public.ad_creatives c WHERE c.id = ad_campaigns.creative_id AND NOT c.active)
    AND NOT EXISTS (SELECT 1 FROM public.ad_stats_daily s
                     WHERE s.creative_id = ad_campaigns.creative_id AND s.impressions > 0)
  )
);

DROP POLICY IF EXISTS ad_campaigns_stop_guard ON public.ad_campaigns;
CREATE POLICY ad_campaigns_stop_guard ON public.ad_campaigns AS RESTRICTIVE FOR UPDATE TO auth_user
USING (true)
WITH CHECK (
  stopped_on >= CURRENT_DATE + 1
  OR (
    stopped_on = starts_on
    AND (auth.fun_auth_has_perm('marketing', 'manage') OR auth.fun_auth_has_perm('ads', 'manage'))
    AND EXISTS (SELECT 1 FROM public.ad_creative_reviews r
                 WHERE r.creative_id = ad_campaigns.creative_id AND r.status = 'rejected')
    AND NOT EXISTS (SELECT 1 FROM public.ad_stats_daily s
                     WHERE s.creative_id = ad_campaigns.creative_id AND s.impressions > 0)
  )
);

-- Impulsionamentos têm uma policy de UPDATE só (`boosts_stop`); a mesma trava vale para eles.
DROP POLICY IF EXISTS boosts_stop_guard ON public.boosts;
CREATE POLICY boosts_stop_guard ON public.boosts AS RESTRICTIVE FOR UPDATE TO auth_user
USING (true)
WITH CHECK (stopped_on >= CURRENT_DATE + 1);

INSERT INTO auth.plugin_registry (name, version)
VALUES ('marketing', '1.5.0')
ON CONFLICT (name) DO UPDATE SET version = EXCLUDED.version;

NOTIFY pgrst, 'reload schema';
