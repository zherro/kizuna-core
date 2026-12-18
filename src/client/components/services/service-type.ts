import type { PriceTableRow } from './wizard-steps/price-options';

export type {
  TaxonomyGroup as ServiceGroup,
  TaxonomyCategory as ServiceCategory,
  TaxonomySubcategory as ServiceSubcategory,
} from '../taxonomy/taxonomy-types';

/** `stripHtml` lives in the core text helper — re-exported here for the step components. */
export { stripHtml } from '../../../lib/helper/text.helper';

export type ServiceRecord = {
  id: string;
  uid: string;
  title: string;
  categoryGroupId: string | null;
  categoryGroup?: {
    id: string;
    name: string;
    slug?: string;
    active?: boolean;
    icon?: string;
  } | null;
  categoryId: string;
  category?: {
    id: string;
    name: string;
    slug?: string;
    icon?: string;
    /** form_key de um `public.forms` ativo — passthrough cru do PostgREST (snake_case, como todo
     * `category`/`categoryGroup` aqui). Usado pra escolher o layout de detalhe/card por categoria
     * (ver `client/components/services/detail/category-style`). */
    form_key?: string | null;
    request_form_key?: string | null;
  } | null;
  description: string;
  startingPrice: number;
  priceUnit: string;
  urgentAvailable: boolean;
  extras: Record<string, unknown>;
  status: string;
  sponsored: boolean;
  /** Total de "gostei" (mantido por trigger em `services.like_count`). */
  likeCount: number;
  serviceLocation: string | null;
  active: boolean;
  /** Fim da validade do anúncio (ISO UTC) ou null = sem validade. */
  expiresAt?: string | null;
  createdBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ServiceSubcategoryLink = {
  id: string;
  serviceId: string;
  categoryGroupId: string | null;
  categoryId: string;
  categorySubId: string;
  active: boolean;
};

/**
 * The mutable state the services wizard carries across steps. Kept flat — every step reads and
 * `patch`es a subset. `groupId`/`categoryId`/`subcategoryIds` stay local until the `category`
 * step persists (they become `services` columns + `service_categories_sub` rows there).
 */
export type ServiceWizardState = {
  title: string;
  groupId: string;
  categoryId: string;
  subcategoryIds: string[];
  description: string;
  serviceLocation: string;
  startingPrice: number;
  priceUnit: string;
  /**
   * "A combinar" escolhido de propósito no passo `price`. Sem valor e sem "A combinar", o passo
   * não deixa seguir (começa sem escolha). Não é coluna: o valor gravado fica 0.
   */
  priceToAgree?: boolean;
  /** Validade do anúncio (ISO UTC) ou null. Só editável quando o perfil `price` a habilita. */
  expiresAt: string | null;
  imageIds: string[];
  /** Tabela de preços (só quando o perfil do passo `price` a habilita). Vive em
   * `services.extras.priceTable` (jsonb), não numa coluna — gravada via `persistExtras`. */
  priceTable?: PriceTableRow[];
  decision: string;
  rejectionReason: string;
  decisionNote: string;
  /** Transient: validity reported by the dynamic per-category form step. Not a `services` column
   * (the resource `mapInput` ignores unknown keys), only drives that step's `canContinue`. */
  dynamicFormValid: boolean;
  /** `services.extras` na edição: completa campos do formulário da categoria sem resposta salva
   * (anúncios importados guardam os dados em `extras`). */
  formFallback?: Record<string, unknown> | null;
  /** Passo `location`, `refs` da config: valores por chave de `extras` (local do evento, pontos
   * de venda…). Começa com o `extras` salvo; só as chaves do perfil são gravadas. */
  serviceRefs?: Record<string, unknown>;
  /** Já completou `serviceRefs` com as respostas do formulário (uma vez por anúncio). */
  serviceRefsFromAnswers?: boolean;
  /** Transient: outro passo (ex.: título) pede pro passo de categoria abrir já na lista de
   * categorias (`'picker'`) em vez de nas especialidades. Consumido e limpo por `StepCategory`. */
  categoryStage?: '' | 'picker';
  /** Transient: the reference address form on `location` is filled (no_cliente/no_estabelecimento
   * only) — drives that step's `canContinue`. The address itself stays local-only/not persisted
   * (see `StepLocation`); this is just the completeness flag. */
  addressComplete: boolean;
  /** Endereços do serviço (model `addresses` do passo `location`). */
  addresses: ServiceAddress[];
  /** Transient: último conjunto sabidamente gravado no banco — base do diff do `persist`. */
  addressesSnapshot?: ServiceAddress[];
  /** Passo `links` (só com a permissão `services.link`): `extras.codigo`, `extras.tags` (texto
   * separado por vírgula) e `extras.vinculosTitulo`. */
  codigo?: string;
  tagsText?: string;
  vinculosTitulo?: string;
  /** Transient: o que estava gravado ao carregar — base do diff do passo `links`. */
  linksSnapshot?: { codigo: string; tags: string[]; vinculosTitulo: string };
};

/** Endereço de atendimento do serviço (linha de `service_addresses`). `id` só existe depois de
 * persistido; `clientId` é a chave estável da linha na UI (nunca vai pro banco). */
export type ServiceAddress = {
  id?: string;
  clientId: string;
  label: string;
  zipCode: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  cityIbge: string | null;
  latitude: number | null;
  longitude: number | null;
  placeId: string | null;
  isPrimary: boolean;
  /** E-38: mostrar rua, número e mapa no anúncio público. Padrão `false`; só vale para "lugar de
   * atendimento" (`no_estabelecimento`) — nos outros tipos o banco nunca expõe o endereço. */
  showExact: boolean;
};

export const SERVICE_WIZARD_INITIAL_STATE: ServiceWizardState = {
  title: '',
  groupId: '',
  categoryId: '',
  subcategoryIds: [],
  description: '',
  serviceLocation: '',
  startingPrice: 0,
  priceUnit: 'quote',
  expiresAt: null,
  imageIds: [],
  decision: '',
  rejectionReason: '',
  decisionNote: '',
  dynamicFormValid: true,
  addressComplete: false,
  addresses: [],
};

/** Enum display labels moved to `./service-labels`; re-exported for back-compat. */
export { SERVICE_STATUS_LABEL, SERVICE_LOCATION_LABEL, PRICE_UNIT_LABEL } from './service-labels';

/** Formas de cobrança do wizard (subconjunto curado de `price_unit`) com rótulo/ajuda GENÉRICOS —
 * servem a qualquer área (casa, limpeza, aulas…). O enum no banco tem o conjunto completo. O
 * projeto troca a lista e os textos por grupo/categoria via `stepProfiles.price` (`textKey` →
 * `messages.wizard.price.options`) — ex.: as formas de cobrar de festa (cachê, diária de salão)
 * só nos grupos de eventos. Antes esta lista era a do nicho de eventos para TODAS as áreas, e o
 * técnico de ar-condicionado só via "cachê do show" e "hora de DJ". */
export const SERVICE_PRICE_UNIT_OPTIONS: Array<{ value: string; label: string; hint: string }> = [
  { value: 'service', label: 'Por serviço', hint: 'Preço fechado por serviço feito' },
  { value: 'visit', label: 'Por visita', hint: 'Valor da visita ou do atendimento' },
  { value: 'hour', label: 'Por hora', hint: 'Valor de cada hora de trabalho' },
  { value: 'day', label: 'Por diária', hint: 'Valor do dia de trabalho ou de locação' },
  { value: 'unit', label: 'Por unidade', hint: 'Valor por peça, item ou pessoa' },
  { value: 'quote', label: 'Sob orçamento', hint: 'Você combina o valor no chat' },
];

/** Unidade de preço pré-selecionada conforme a categoria escolhida. É só um empurrão de UX — o
 * usuário sempre pode trocar. Cai em 'quote' pra qualquer slug novo. */
export function defaultPriceUnitForCategory(categorySlug?: string | null): string {
  switch (categorySlug) {
    case 'espacos-para-festas':
    case 'mesas-cadeiras-e-estrutura':
    case 'som-e-iluminacao':
      return 'day';
    case 'buffet-e-alimentacao':
      return 'unit';
    case 'musica-e-animacao':
      return 'service';
    default:
      return 'quote';
  }
}

/** `extras`/`ServiceRecord` helpers moved to `./service-helpers`; re-exported for back-compat. */
export { fileUrl, thumbUrl, coverImage, formatServicePrice } from './service-helpers';
