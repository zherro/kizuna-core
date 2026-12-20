import { parseActive } from '../utils/resource-utils';
import type { ResourceConfig } from '../types/resource-config';

/**
 * `ResourceConfig`s for the `services` plugin tables, exposed through a consuming app's
 * `/api/resources/[resource]` proxy. A consuming project imports `resourceServices` and
 * spreads it into its own `postgrestResources` registry.
 *
 * - `services` — the provider's service listing. `mapInput` is a clean snake-only projection:
 *   it reads camelCase or snake_case aliases for every field and returns only snake_case
 *   columns, never spreading the raw `input` (which would leak camelCase keys to PostgREST).
 *   `tenant_id` / `created_by` are never emitted — DB defaults own them.
 * - `service_categories_sub` — the `services` <-> taxonomy join table.
 * - `service_moderations` — one row per moderation decision. The route NEVER writes it
 *   (`mapInput: () => ({})`); all writes go through the `fn_service_moderate` RPC, which inserts
 *   the moderation row and derives `services.status` atomically.
 */
export const resourceServices: Record<string, ResourceConfig> = {
  services: {
    schema: 'public',
    table: 'services',
    returnRepresentation: true,
    select:
      'id,uid,title,category_group:categories_group(id, name, slug, active, icon),category:categories(id, name, slug, icon, form_key, request_form_key),category_id,description,starting_price,price_unit,urgent_available,extras,status,sponsored,like_count,service_location,active,expires_at,created_by,created_at,updated_at',
    primaryKey: 'id',
    defaultOrder: 'created_at',
    searchableColumns: ['title', 'description'],
    // Fora do `select`, mas filtradas pelas telas: `tenant_id` = "meus anúncios" (meus-servicos,
    // marketing, métricas) e `category_group_id` = filtro de grupo em /painel/meus-servicos.
    filterableColumns: ['tenant_id', 'category_group_id'],
    requiredFields: ['title', 'category_id'],
    // switch "Ativo" em /painel/meus-servicos: inativar é a exclusão lógica feita pelo próprio dono
    toggleFields: ['active'],
    mapInput: (input) => {
      const title = String(input.title ?? '').trim();
      // categories_group.id/categories.id/categories_sub.id are bigserial (migrated from uuid
      // 2026-08-31) — category_group_id/category_id are bigint FKs, back to Number().
      const categoryIdRaw = input.categoryId ?? input.category_id;
      const categoryId = Number(categoryIdRaw);
      const categoryGroupIdRaw = input.categoryGroupId ?? input.category_group_id;
      const categoryGroupId = Number(categoryGroupIdRaw);
      const startingPriceRaw = input.startingPrice ?? input.starting_price;
      const startingPrice = Number(startingPriceRaw);
      const extras =
        input.extras && typeof input.extras === 'object' ? input.extras : (input.extras ?? {});
      // service_location has a CHECK constraint (no_cliente|no_estabelecimento|remoto) that
      // rejects '' — only NULL or one of those values passes, so an unanswered step must send
      // null, never the empty-string default a not-yet-selected form field starts with.
      const serviceLocation = String(input.serviceLocation ?? input.service_location ?? '').trim();

      // expires_at é timestamptz NULL: só ISO válido passa; vazio/inválido → null.
      const expiresRaw = input.expiresAt ?? input.expires_at;
      const expiresDate =
        typeof expiresRaw === 'string' && expiresRaw.trim() ? new Date(expiresRaw.trim()) : null;
      const expiresAt =
        expiresDate && Number.isFinite(expiresDate.getTime()) ? expiresDate.toISOString() : null;

      return {
        title,
        category_group_id: Number.isFinite(categoryGroupId) ? categoryGroupId : null,
        category_id: Number.isFinite(categoryId) ? categoryId : null,
        description: input.description ?? null,
        starting_price: Number.isFinite(startingPrice) ? startingPrice : 0,
        price_unit: input.priceUnit ?? input.price_unit ?? 'quote',
        urgent_available: parseActive(input.urgentAvailable ?? input.urgent_available ?? false),
        extras,
        status: input.status ?? 'pending',
        sponsored: parseActive(input.sponsored ?? false),
        service_location: serviceLocation || null,
        active: parseActive(input.active ?? true),
        expires_at: expiresAt,
      };
    },
    mapOutput: (record) => {
      const categoryGroup =
        record.category_group && typeof record.category_group === 'object'
          ? (record.category_group as { id?: unknown })
          : null;
      const category =
        record.category && typeof record.category === 'object'
          ? (record.category as { id?: unknown })
          : null;

      return {
        id: String(record.id ?? ''),
        uid: record.uid,
        title: String(record.title ?? ''),
        categoryGroup,
        categoryGroupId: categoryGroup?.id ? String(categoryGroup.id) : null,
        category,
        categoryId: record.category_id ? String(record.category_id) : '',
        description: String(record.description ?? ''),
        startingPrice: record.starting_price ?? 0,
        priceUnit: String(record.price_unit ?? 'quote'),
        urgentAvailable: parseActive(record.urgent_available),
        extras: record.extras && typeof record.extras === 'object' ? record.extras : {},
        status: String(record.status ?? 'pending'),
        sponsored: parseActive(record.sponsored),
        likeCount: Number(record.like_count ?? 0),
        serviceLocation: record.service_location ?? null,
        active: parseActive(record.active),
        expiresAt: record.expires_at ?? null,
        createdBy: record.created_by ? String(record.created_by) : null,
        createdAt: record.created_at ?? record.createdAt,
        updatedAt: record.updated_at ?? record.updatedAt,
      };
    },
  },
  // `services` <-> taxonomy join table (a service can list multiple category/subcategory pairs).
  service_categories_sub: {
    schema: 'public',
    table: 'service_categories_sub',
    returnRepresentation: true,
    select:
      'id,service_id,category_group_id,category_id,category_sub_id,active,created_at,updated_at',
    primaryKey: 'id',
    defaultOrder: 'created_at',
    searchableColumns: [],
    requiredFields: ['service_id', 'category_id', 'category_sub_id'],
    maxPageSize: 200,
    mapInput: (input) => {
      const serviceIdRaw = input.serviceId ?? input.service_id;
      const serviceId = Number(serviceIdRaw);
      const categoryIdRaw = input.categoryId ?? input.category_id;
      const categoryId = Number(categoryIdRaw);
      const categorySubIdRaw = input.categorySubId ?? input.category_sub_id;
      const categorySubId = Number(categorySubIdRaw);
      const categoryGroupIdRaw = input.categoryGroupId ?? input.category_group_id;
      const categoryGroupId = Number(categoryGroupIdRaw);

      return {
        service_id: Number.isFinite(serviceId) ? serviceId : null,
        category_group_id: Number.isFinite(categoryGroupId) ? categoryGroupId : null,
        category_id: Number.isFinite(categoryId) ? categoryId : null,
        category_sub_id: Number.isFinite(categorySubId) ? categorySubId : null,
        active: parseActive(input.active ?? true),
      };
    },
    mapOutput: (record) => ({
      id: String(record.id ?? ''),
      serviceId: record.service_id ? String(record.service_id) : '',
      categoryGroupId: record.category_group_id ?? record.categoryGroupId ?? null,
      categoryId: record.category_id ? String(record.category_id) : '',
      categorySubId: record.category_sub_id ? String(record.category_sub_id) : '',
      active: parseActive(record.active),
      createdAt: record.created_at ?? record.createdAt,
      updatedAt: record.updated_at ?? record.updatedAt,
    }),
  },
  // Endereços do serviço (N por serviço). `tenant_id`/`created_by` são default do banco — nunca emitidos.
  service_addresses: {
    schema: 'public',
    table: 'service_addresses',
    returnRepresentation: true,
    select:
      'id,service_id,label,zip_code,street,number,complement,neighborhood,city,state,city_ibge,latitude,longitude,place_id,is_primary,show_exact,active,created_at,updated_at',
    primaryKey: 'id',
    defaultOrder: 'created_at',
    searchableColumns: [],
    requiredFields: ['service_id'],
    maxPageSize: 50,
    mapInput: (input) => {
      const serviceId = Number(input.serviceId ?? input.service_id);
      const text = (v: unknown) => {
        const t = String(v ?? '').trim();
        return t || null;
      };
      const coord = (v: unknown) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      };
      const state = text(input.state)?.toUpperCase().slice(0, 2) ?? null;
      const ibge = String(input.cityIbge ?? input.city_ibge ?? '').replace(/\D/g, '');
      const zip = String(input.zipCode ?? input.zip_code ?? '').replace(/\D/g, '');
      return {
        service_id: Number.isFinite(serviceId) ? serviceId : null,
        label: text(input.label),
        zip_code: zip || null,
        street: text(input.street),
        number: text(input.number),
        complement: text(input.complement),
        neighborhood: text(input.neighborhood),
        city: text(input.city),
        state,
        city_ibge: ibge || null,
        latitude: coord(input.latitude),
        longitude: coord(input.longitude),
        place_id: text(input.placeId ?? input.place_id),
        is_primary: parseActive(input.isPrimary ?? input.is_primary ?? false),
        // E-38: "mostrar o endereço exato" — padrão desligado; só vale p/ lugar de atendimento.
        show_exact: parseActive(input.showExact ?? input.show_exact ?? false),
        active: parseActive(input.active ?? true),
      };
    },
    mapOutput: (record) => {
      const coord = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      return {
        id: String(record.id ?? ''),
        serviceId: record.service_id != null ? String(record.service_id) : '',
        label: record.label ?? '',
        zipCode: record.zip_code ?? '',
        street: record.street ?? '',
        number: record.number ?? '',
        complement: record.complement ?? '',
        neighborhood: record.neighborhood ?? '',
        city: record.city ?? '',
        state: record.state ?? '',
        cityIbge: record.city_ibge ?? null,
        latitude: coord(record.latitude),
        longitude: coord(record.longitude),
        placeId: record.place_id ?? null,
        isPrimary: parseActive(record.is_primary),
        showExact: parseActive(record.show_exact),
        active: parseActive(record.active),
        createdAt: record.created_at ?? record.createdAt,
        updatedAt: record.updated_at ?? record.updatedAt,
      };
    },
  },
  // Leitura PÚBLICA dos endereços (E-38): a view `service_addresses_public` (services 0020) aplica a
  // regra no banco — rua, número, CEP, nome do local e ponto só saem para "lugar de atendimento"
  // com `show_exact`. Somente leitura; escrever é no recurso `service_addresses` (dono/moderação).
  service_addresses_public: {
    schema: 'public',
    table: 'service_addresses_public',
    listRequiresAuth: false,
    select:
      'id,service_id,label,zip_code,street,number,complement,neighborhood,city,state,city_ibge,latitude,longitude,is_primary,show_exact,active',
    primaryKey: 'id',
    defaultOrder: 'id',
    searchableColumns: [],
    maxPageSize: 50,
    mapOutput: (record) => {
      const coord = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      return {
        id: String(record.id ?? ''),
        serviceId: record.service_id != null ? String(record.service_id) : '',
        label: record.label ?? '',
        zipCode: record.zip_code ?? '',
        street: record.street ?? '',
        number: record.number ?? '',
        complement: record.complement ?? '',
        neighborhood: record.neighborhood ?? '',
        city: record.city ?? '',
        state: record.state ?? '',
        cityIbge: record.city_ibge ?? null,
        latitude: coord(record.latitude),
        longitude: coord(record.longitude),
        isPrimary: parseActive(record.is_primary),
        showExact: parseActive(record.show_exact),
        active: parseActive(record.active),
      };
    },
  },
  // One row per moderation decision — never updated, always inserted, and only ever by the
  // `fn_service_moderate` RPC (which also derives `services.status`). The generic route must not
  // write it, hence `mapInput: () => ({})`. Who moderated is tracked via `created_by` (DB
  // default), same as `tenant_id`; there is no `reviewer_id` column.
  service_moderations: {
    schema: 'public',
    table: 'service_moderations',
    returnRepresentation: true,
    select:
      'id,uid,service_id,priority,decision,decision_note,rejection_reason,decided_at,auto_approved,active,created_by,created_at,updated_at',
    primaryKey: 'id',
    defaultOrder: 'created_at',
    searchableColumns: ['decision_note', 'rejection_reason'],
    requiredFields: ['service_id', 'decision'],
    mapInput: () => ({}),
    mapOutput: (record) => ({
      id: String(record.id ?? ''),
      uid: record.uid,
      serviceId: record.service_id != null ? String(record.service_id) : '',
      reviewerId: record.created_by ?? null,
      priority: Number(record.priority ?? 2),
      decision: record.decision ?? null,
      decisionNote: record.decision_note ?? '',
      rejectionReason: record.rejection_reason ?? null,
      decidedAt: record.decided_at ?? null,
      autoApproved: parseActive(record.auto_approved),
      active: parseActive(record.active),
      createdAt: record.created_at ?? record.createdAt,
      updatedAt: record.updated_at ?? record.updatedAt,
    }),
  },
  // Leitura pública da view `vw_category_service_stats` (plugin services, 0002) — 1 linha por
  // categoria com ao menos um anúncio publicado. Usada pelo <CategoryCarousel onlyWithListings>.
  category_service_stats: {
    schema: 'public',
    table: 'vw_category_service_stats',
    listRequiresAuth: false,
    publicCacheSeconds: 300,
    // Uma linha por categoria com anúncio; o carrossel cruza com a lista toda (teto padrão: 100).
    maxPageSize: 1000,
    select: 'category_id,category_name,services_count',
    primaryKey: 'category_id',
    defaultOrder: 'category_name',
    searchableColumns: ['category_name'],
    mapOutput: (record) => ({
      id: record.category_id,
      categoryId: record.category_id,
      name: record.category_name,
      servicesCount: Number(record.services_count ?? 0),
    }),
  },
  // Mesma view, só as colunas que a migração services/0013 acrescentou (subcategorias com anúncio
  // vivo, grupo primário e grupos). Separado de `category_service_stats` de propósito: o carrossel
  // da home/busca depende daquele resource, que NÃO pode quebrar se a 0013 ainda não foi aplicada.
  // Quem usa (filtro da busca) trata a falha como "sem facetas".
  category_service_facets: {
    schema: 'public',
    table: 'vw_category_service_stats',
    listRequiresAuth: false,
    publicCacheSeconds: 300,
    maxPageSize: 1000,
    select: 'category_id,subcategory_ids,category_group_id,group_ids',
    primaryKey: 'category_id',
    defaultOrder: 'category_id',
    searchableColumns: [],
    mapOutput: (record) => ({
      id: record.category_id,
      categoryId: record.category_id,
      subcategoryIds: Array.isArray(record.subcategory_ids) ? record.subcategory_ids : [],
      categoryGroupId: record.category_group_id ?? null,
      groupIds: Array.isArray(record.group_ids) ? record.group_ids : [],
    }),
  },
};
