'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useResourceOptions } from '../../hooks/use-resource-options';
import { useAppPreferences } from '../../providers/app-preferences-provider';
import { useAuth } from '../../providers/auth-provider';
import { serviceLinksOf } from '../../../shared/service-tags';
import {
  Wizard,
  createWizardFromJson,
  type WizardCompletion,
  type WizardConversationAdapter,
  type WizardStepContext,
} from '../wizard';
import { SERVICE_WIZARD_STEPS } from './wizard-steps';
import { filterCreatable, unknownCreatableSlugs } from './wizard-steps/creatable';
import { buildServiceWizardRegistry } from './wizard-steps/build-registry';
import { isAddressComplete } from './wizard-steps/service-addresses';
import type { PriceTableRow } from './wizard-steps/price-options';
import type { ServiceWizardJsonConfig } from './wizard-steps/wizard-config';
import type {
  ServiceAddress,
  ServiceWizardState,
  ServiceGroup,
  ServiceCategory,
  ServiceSubcategory,
} from './service-type';

type WizardMode = 'create' | 'edit' | 'review';

type ServicoWizardPageProps = {
  mode: WizardMode;
  serviceId: string | null;
  /** Entrada `wizards.<nome>` do `kizuna.config.json` do projeto (dado puro — cruza Server → Client). */
  wizardConfig: ServiceWizardJsonConfig;
  /**
   * Hook da Naví conversacional (só chamadores client-side; função não cruza Server → Client).
   * Só é usado em `create` e quando `wizardConfig.assistant` é `true`.
   */
  useConversation?: (groups: { id: unknown; slug?: unknown }[]) => WizardConversationAdapter;
};

type ServiceRecord = {
  id: string;
  title?: string;
  categoryGroupId?: string | null;
  categoryId?: string | null;
  description?: string;
  serviceLocation?: string | null;
  startingPrice?: number | null;
  priceUnit?: string | null;
  expiresAt?: string | null;
  extras?: Record<string, unknown> | null;
  [key: string]: unknown;
};

type ServiceSubcategoryLink = {
  id: string;
  categorySubId: string | number;
  [key: string]: unknown;
};

type ServiceAddressRecord = Omit<ServiceAddress, 'clientId'> & { id: string };

const EMPTY_STATE: ServiceWizardState = {
  title: '',
  groupId: '',
  categoryId: '',
  subcategoryIds: [],
  description: '',
  serviceLocation: '',
  startingPrice: 0,
  // Vazio: o passo `price` aplica o padrão do perfil ao chegar lá. 'quote' aqui contava o passo
  // como respondido ("sob orçamento") e o questionário pulava o preço (e2e 2026-11-29).
  priceUnit: '',
  priceToAgree: false,
  expiresAt: null,
  imageIds: [],
  decision: '',
  rejectionReason: '',
  decisionNote: '',
  dynamicFormValid: true,
  addressComplete: false,
  addresses: [],
};

const ACTIVE_ONLY = { active: true } as const;

type SubmittedMessages = {
  title?: string;
  description?: string;
  list?: string;
  another?: string;
};

/** Chama a RPC de descarte do rascunho (`wizards.servicos.draft.discardRpc`) pelo proxy do app. */
async function discardDraft(functionName: string, id: string): Promise<boolean> {
  try {
    const res = await fetch('/api/postgrest/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schema: 'public', functionName, params: { p_id: Number(id) } }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Data-integration layer for the services wizard: loads the taxonomy + (edit/review) the
 * service record and its subcategory links, then hands everything to the core `<Wizard>`
 * engine as pure props. The `Step*` components never fetch — everything comes from here.
 * Replaces the retired `service-wizard.tsx` (1101 linhas).
 */
export function ServicoWizardPage({
  mode,
  serviceId,
  wizardConfig,
  useConversation,
}: ServicoWizardPageProps) {
  const { messages } = useAppPreferences();
  const { user } = useAuth();
  // Seção "Vínculos" (código/tags/título dos vinculados): só com a permissão `services.link`.
  const canLinkService = user?.hasPerm?.('services', 'link') === true;
  // Quem não modera e edita anúncio no ar: mudar título, descrição ou fotos devolve para a análise
  // (guard do banco, migration 0075 do app). Avisa antes, para não ser surpresa.
  const canModerate = user?.hasPerm?.('services', 'moderate') === true;
  const t = messages.wizard.page;
  const { config, layoutProps, assistantEnabled } = useMemo(
    () => createWizardFromJson<ServiceWizardState>(
        wizardConfig,
        buildServiceWizardRegistry(SERVICE_WIZARD_STEPS, wizardConfig)
      ),
    [wizardConfig],
  );
  const { options: allGroups, loading: groupsLoading } = useResourceOptions<ServiceGroup>({
    resource: 'categories_group',
    filter: ACTIVE_ONLY,
  });
  const { options: allCategories, loading: categoriesLoading } = useResourceOptions<ServiceCategory>({
    resource: 'categories',
    filter: ACTIVE_ONLY,
  });
  const { options: subcategories, loading: subcategoriesLoading } =
    useResourceOptions<ServiceSubcategory>({
      resource: 'subcategories',
      filter: ACTIVE_ONLY,
    });

  const [record, setRecord] = useState<ServiceRecord | null>(null);
  const [links, setLinks] = useState<ServiceSubcategoryLink[]>([]);
  const [addressRecords, setAddressRecords] = useState<ServiceAddressRecord[]>([]);
  const [loadingRecord, setLoadingRecord] = useState(mode !== 'create');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (mode === 'create' || !serviceId) return;
    let active = true;

    async function load() {
      setLoadingRecord(true);
      setLoadError('');
      try {
        const res = await fetch(`/api/resources/services/${serviceId}`, {
          cache: 'no-store',
        });
        const data =
          ((await res.json().catch(() => null)) as {
            item?: ServiceRecord;
            message?: string;
          } | null) ?? null;
        if (!active) return;
        if (!res.ok || !data?.item) {
          setLoadError(data?.message ?? t.loadError);
          return;
        }
        setRecord(data.item);

        // Links e endereços são independentes — buscados em paralelo.
        const [linksRes, addressesRes] = await Promise.all([
          fetch(`/api/resources/service_categories_sub?pageSize=100&filter.service_id=${serviceId}`, {
            cache: 'no-store',
          }),
          fetch(`/api/resources/service_addresses?pageSize=50&filter.service_id=${serviceId}`, {
            cache: 'no-store',
          }),
        ]);
        const [linksData, addressesData] = await Promise.all([
          linksRes.json().catch(() => null) as Promise<{ items?: ServiceSubcategoryLink[] } | null>,
          addressesRes.json().catch(() => null) as Promise<{
            items?: ServiceAddressRecord[];
          } | null>,
        ]);
        if (!active) return;
        setLinks(Array.isArray(linksData?.items) ? linksData.items : []);
        setAddressRecords(Array.isArray(addressesData?.items) ? addressesData.items : []);
      } catch {
        if (active) setLoadError(t.loadError);
      } finally {
        if (active) setLoadingRecord(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [mode, serviceId, t.loadError]);

  // `wizardConfig.creatable` restringe onde se CRIA anúncio (só aqui; busca/detalhe não mudam).
  // Root e a moderação (`review`) veem tudo; em edição o grupo/categoria já gravados continuam.
  const creatable = wizardConfig.creatable;
  const bypassCreatable = user?.is_root === true || mode === 'review';
  const keepGroupId = record?.categoryGroupId;
  const keepCategoryId = record?.categoryId;
  const { groups, categories } = useMemo(
    () =>
      filterCreatable({
        groups: allGroups,
        categories: allCategories,
        creatable,
        bypass: bypassCreatable,
        keep: { groupId: keepGroupId, categoryId: keepCategoryId },
      }),
    [allGroups, allCategories, creatable, bypassCreatable, keepGroupId, keepCategoryId],
  );

  useEffect(() => {
    if (!creatable || groupsLoading || categoriesLoading) return;
    const unknown = unknownCreatableSlugs({ groups: allGroups, categories: allCategories, creatable });
    if (unknown.groups.length || unknown.categories.length) {
      console.warn(
        `wizards.servicos.creatable: slug(s) fora da taxonomia — grupos: [${unknown.groups.join(', ')}], categorias: [${unknown.categories.join(', ')}]`,
      );
    }
  }, [creatable, allGroups, allCategories, groupsLoading, categoriesLoading]);

  // Rascunho (`wizardConfig.draft`): cadastro novo nasce `draft`; retomar um rascunho abre no
  // primeiro passo que falta; "Concluir" manda para análise e mostra a tela de fim.
  const draftCfg = wizardConfig.draft;
  const draftFlow = Boolean(draftCfg) && (mode === 'create' || record?.status === 'draft');
  const createAsDraft = Boolean(draftCfg) && mode === 'create';

  const entities = useMemo(
    () => ({
      createAsDraft,
      groups,
      categories,
      subcategories,
      groupsLoading,
      categoriesLoading,
      subcategoriesLoading,
      serviceSubcategoryLinks: links,
      canLinkService,
    }),
    [
      createAsDraft,
      canLinkService,
      groups,
      categories,
      subcategories,
      groupsLoading,
      categoriesLoading,
      subcategoriesLoading,
      links,
    ],
  );

  const initialState = useMemo<ServiceWizardState>(() => {
    if (mode === 'create' || !record) return EMPTY_STATE;
    const savedImages = record.extras?.images;
    const saved = serviceLinksOf(record.extras);
    const linksState = canLinkService
      ? {
          codigo: saved.codigo,
          tagsText: saved.tags.join(', '),
          vinculosTitulo: saved.vinculosTitulo,
          linksSnapshot: saved,
        }
      : {};
    const addresses: ServiceAddress[] = addressRecords.map((a) => ({
      ...a,
      clientId: `addr-${a.id}`,
    }));
    return {
      title: record.title ?? '',
      groupId: record.categoryGroupId ?? '',
      categoryId: record.categoryId ?? '',
      subcategoryIds: links.map((link) => String(link.categorySubId)),
      description: record.description ?? '',
      serviceLocation: record.serviceLocation ?? '',
      startingPrice: record.startingPrice ?? 0,
      // Rascunho com o padrão do banco ('quote' + 0) ainda não respondeu o preço.
      priceUnit:
        record.status === 'draft' &&
        (record.priceUnit ?? 'quote') === 'quote' &&
        !(Number(record.startingPrice ?? 0) > 0)
          ? ''
          : (record.priceUnit ?? 'quote'),
      // Anúncio já enviado com valor 0 foi "A combinar"; no rascunho, 0 pode ser "ainda não
      // respondeu" — aí o passo pede a escolha de novo.
      priceToAgree: record.status !== 'draft' && !(Number(record.startingPrice ?? 0) > 0),
      expiresAt: record.expiresAt ?? null,
      imageIds: Array.isArray(savedImages) ? savedImages.map(String) : [],
      priceTable: Array.isArray(record.extras?.priceTable)
        ? (record.extras.priceTable as PriceTableRow[])
        : [],
      decision: '',
      rejectionReason: '',
      decisionNote: '',
      dynamicFormValid: true,
      formFallback: record.extras ?? null,
      serviceRefs: { ...(record.extras ?? {}) },
      addressComplete: addresses.some((a) => isAddressComplete(a)),
      addresses,
      addressesSnapshot: addresses,
      ...linksState,
    };
  }, [mode, record, links, addressRecords, canLinkService]);

  // Naví conversacional é `create`-only e opt-in pelo JSON (`assistant: true`). O hook, quando
  // fornecido, roda sempre (regra de hooks) — só não é passado fora do create.
  const naviConversation = useConversation?.(
    groups.map((g) => ({ id: g.id, slug: (g as { slug?: unknown }).slug })),
  );
  const conversation = assistantEnabled && mode === 'create' ? naviConversation : undefined;

  const submitted = (messages.wizard as { submitted?: SubmittedMessages }).submitted ?? {};
  const listHref =
    draftCfg?.listHref ?? wizardConfig.finishHrefByMode?.create ?? '/painel/meus-servicos';
  const completion: WizardCompletion | null = draftFlow
    ? {
        title: submitted.title ?? 'Enviado para análise',
        description:
          submitted.description ??
          'A equipe confere o anúncio e avisa você quando ele for publicado.',
        primary: { label: submitted.list ?? 'Ver meus anúncios', href: listHref },
        ...(draftCfg?.newHref
          ? { secondary: { label: submitted.another ?? 'Criar outro anúncio', href: draftCfg.newHref } }
          : {}),
      }
    : null;
  const onComplete = draftFlow
    ? async (ctx: WizardStepContext<ServiceWizardState>) => {
        const r = await ctx.persist({ status: 'pending' });
        return r.ok;
      }
    : undefined;
  const discardRpc = draftCfg?.discardRpc;
  const onDiscard =
    draftFlow && discardRpc ? (id: string) => discardDraft(discardRpc, id) : undefined;

  const taxonomyLoading = groupsLoading || categoriesLoading || subcategoriesLoading;

  if (taxonomyLoading || loadingRecord) {
    return (
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 rounded-md border border-border bg-background px-3 py-3 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t.loading}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto w-full max-w-3xl rounded-md border border-destructive/40 bg-destructive/5 px-3 py-3 text-sm text-destructive">
        {loadError}
      </div>
    );
  }

  const editingLiveAd = mode === 'edit' && record?.status === 'active' && !canModerate;

  return (
    <>
      {editingLiveAd ? (
        <p
          role="note"
          className="mx-auto mb-3 w-full max-w-3xl rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          Se você mudar o título, a descrição ou as fotos, o anúncio sai do ar e volta para a
          análise da equipe. Preço, horário e outros dados mudam na hora.
        </p>
      ) : null}
    <Wizard<ServiceWizardState>
      config={config}
      mode={mode}
      entities={entities}
      initialResourceId={mode === 'create' ? null : serviceId}
      editHref={(id) => `/painel/meus-servicos/${id}`}
      initialRecord={record ?? undefined}
      initialState={initialState}
      conversation={conversation}
      completion={completion}
      onComplete={onComplete}
      onDiscard={onDiscard}
      resumeAtFirstIncomplete={mode === 'edit' && record?.status === 'draft'}
      {...layoutProps}
    />
    </>
  );
}
