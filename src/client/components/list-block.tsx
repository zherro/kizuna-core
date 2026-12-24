'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Fragment, useMemo, useState } from 'react';
import {
  Briefcase,
  ClipboardCheck,
  MapPin,
  Pencil,
  Plus,
  Search,
  Package,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button, buttonVariants } from './ui/button';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { EmptyStateCard } from './ui-better-soft/lists/empty-state-card';
import { GatedCreateLink } from './gated-create-link';
import { useTable } from '../hooks/use-table';
import { useResourceOptions } from '../hooks/use-resource-options';
import { SearchableSelect } from './ui/searchable-select';
import { cn } from '../../lib/utils';
import { TONE_BADGE, type ThemeTone } from '../../lib/ui-tone';

/**
 * `block.props` crosses a Server Component → Client Component boundary
 * (`RenderScreen` → `ListBlock`, see `render-screen.tsx`) — React can only
 * serialize plain data across it, never a function or a component reference
 * (icon, formatter). `screens/*.ts` (server-loaded config modules) embed
 * both indirectly instead: every icon below is a string key resolved
 * against `ICON_MAP` (this file only, never sent through props), and every
 * per-field formatter is a `FieldFormat` — data describing *which*
 * built-in formatting rule to apply, not a function that applies it.
 *
 * Card markup is a 1:1 port of the pre-migration `ListBlock`
 * (`grid grid-cols-[minmax(0,1fr)_auto]`, soft-filled status pill, muted
 * `·`-separated meta row, bold right-aligned stat + uppercase caption,
 * solid-brand action button) — match its classes exactly rather than
 * approximating.
 */
const ICON_MAP: Record<string, LucideIcon> = {
  Briefcase,
  ClipboardCheck,
  MapPin,
  Pencil,
  Sparkles,
  Zap,
};

const ACTION_ICON_MAP: Record<'edit' | 'review', string> = {
  edit: 'Pencil',
  review: 'ClipboardCheck',
};

// Formatters de domínio — o mapa + `registerNamedFormatter` vivem num módulo
// neutro (ver list-block-formatters.ts) para o consumidor poder registrar de
// código que também carrega no servidor. Re-export aqui por compat.
export {
  NAMED_FORMATTERS,
  registerNamedFormatter,
  type NamedFormatter,
} from './list-block-formatters';
import { NAMED_FORMATTERS } from './list-block-formatters';

export type FieldFormat =
  | { type: 'text' }
  | { type: 'fallback'; fallback: string }
  /** For an embedded relation object (e.g. `{ id, name }`) — reads `.name`. */
  | { type: 'relationName'; fallback: string }
  | {
      type: 'enum';
      labels: Record<string, string>;
      fallback?: string;
      tones?: Record<string, ThemeTone>;
    }
  /** `falseLabel` omitted = renders nothing (and no badge) when the value is falsy — for a flag like "Urgência" that should only ever show when on. */
  | { type: 'boolean'; trueLabel: string; falseLabel?: string }
  /** Dispatches to `NAMED_FORMATTERS[name]` — for real domain logic (e.g. price) that can't be expressed as plain data. */
  | { type: 'named'; name: string };

export type FieldDisplayConfig = {
  label: string;
  /** Key into `ICON_MAP`. */
  icon?: string;
  format: FieldFormat;
};

export type ListSelectFilter = {
  /** Coluna do recurso listado que recebe o `eq` (ex.: `category_group_id`). */
  field: string;
  /** Texto da opção "todos" (ex.: "Todos os grupos"); também é o rótulo acessível. */
  label: string;
  /** Recurso que fornece as opções (`id` = valor). */
  resource: string;
  /** Campo do item de opção usado como texto. Padrão `name`. */
  labelField?: string;
  /** Restringe as opções pelo valor de outro filtro: `filter` = `field` do filtro pai,
   * `optionField` = coluna do recurso de opções (ex.: `category_group_id` em `categories`). */
  dependsOn?: { filter: string; optionField: string };
};

export type ListBlockConfig = {
  resource: string;
  pageSize?: number;
  title?: string;
  action: {
    label: string;
    hrefBase: string;
    icon?: 'edit' | 'review';
    /** `outline` = botão discreto (telas do dono, onde a ação é rotineira). Padrão: cheio. */
    variant?: 'primary' | 'outline';
  };
  /**
   * Ação extra por linha (ex.: "Impulsionar" em Minhas publicações). `href` com `{campo}` trocado
   * pelo valor do item (ex.: `{uid}`). `showWhen`: só aparece se TODOS os campos do item (já mapeado) baterem. Dado puro.
   */
  secondaryAction?: {
    label: string;
    href: string;
    showWhen?: Record<string, string | number | boolean>;
  };
  statusFilter?: {
    defaultValue?: string;
    /** Valor do botão de filtro (padrão `pending`) e o texto dele (padrão "Pendentes"). */
    value?: string;
    label?: string;
  };
  /**
   * Switch liga/desliga por linha (ex.: "Ativo" em /painel/meus-servicos): PATCH só com
   * `{ [column]: boolean }` em `/api/resources/<resource>/<id>`. A coluna precisa estar em
   * `toggleFields` do `ResourceConfig`, senão a rota passa o corpo pelo `mapInput`.
   * `field` = chave no item já mapeado (`mapOutput`); `column` = coluna no banco (padrão: `field`).
   * Desligado, o card fica esmaecido. Dado puro (cruza Server → Client).
   */
  toggle?: {
    field: string;
    column?: string;
    /** Texto ao lado do switch, ligado e desligado. */
    onLabel: string;
    offLabel: string;
    /** Toast ao ligar/desligar. */
    onMessage?: string;
    offMessage?: string;
  };
  /**
   * When truthy, both `createAction` and `emptyState`'s create CTA are gated: clicking checks
   * onboarding completion (via the existing `fn_is_onboarding_completed` RPC, over the generic
   * `/api/postgrest/rpc` route — DB-side, scoped to the logged-in user via the JWT; the value
   * here only decides whether to run the check at all, it isn't sent to the RPC) before
   * navigating, redirecting to `/painel/onboarding` instead if it's not done. Resolve from
   * `ScreenContext` via `"$session.xxx"` in the screen config — see `context.ts`. Omitted
   * entirely on screens that don't need the gate (e.g. admin listings), so the create button
   * behaves as a plain link.
   */
  createGateUserId?: string;
  /**
   * Níveis de conta: ação (ex.: `'service.create'`) checada em `GET /api/account/level?action=`
   * no clique do "Novo". Negado → `/painel/onboarding?acao=<acao>`. Tem precedência sobre o
   * check de onboarding; se o projeto não tiver a rota (404), cai no check antigo. Só UX — a
   * página de criação barra de novo no servidor (`canDoServer`).
   */
  createGateAction?: string;
  /**
   * Always-on filters (raw PostgREST column name → value, e.g. `{ tenant_id: '...' }`), merged
   * with `statusFilter`'s current value and sent on every request — not user-adjustable, unlike
   * `statusFilter`. The one way to scope a listing (e.g. `/painel/meus-servicos` to the caller's
   * own tenant) without leaking every tenant's rows; resolve the value from `ScreenContext` via
   * `"$session.xxx"` in the screen config rather than hardcoding it — see `context.ts`.
   */
  fixedFilters?: Record<string, string>;
  /**
   * Filtros de seleção (dropdown) sobre colunas do recurso listado, com opções vindas de outro
   * recurso — ex.: grupo de categoria e categoria em /painel/meus-servicos. `dependsOn` encadeia:
   * as opções deste filtro são restritas pelo valor escolhido em outro (e ele limpa quando o pai
   * muda). Dado puro (cruza Server → Client), sem funções.
   */
  selectFilters?: ListSelectFilter[];
  /** Coluna de ordenação (padrão: `defaultOrder` do recurso) e direção (padrão: `desc`). */
  orderBy?: string;
  orderDirection?: 'asc' | 'desc';
  createAction?: { href: string; label: string };
  /**
   * `message`/`description` cobrem "nada cadastrado ainda"; sem eles o texto é montado com
   * `singularName` no masculino. Telas que precisam de gênero/termo próprio passam a frase pronta
   * (ver `shared/vocabulary`, `"$vocab.noneRegistered"`).
   */
  emptyState?: {
    message?: string;
    description?: string;
    ctaHref?: string;
    ctaLabel?: string;
  };
  displayConfig?: {
    /** Key into `ICON_MAP`. */
    icon?: string;
    singularName?: string;
    /** Plural para a contagem ("3 serviços"); sem ele, "registros". */
    pluralName?: string;
    /** Título do estado "busca/filtro sem resultado". Padrão: `Nenhum {singularName} encontrado`. */
    notFoundMessage?: string;
    fields?: Record<string, FieldDisplayConfig>;
    /** Rendered as small soft-filled pills in the meta row (status/sponsored/urgent...). */
    badgeFields?: string[];
    /** Rendered as plain `·`-separated text in the same meta row, after the badges. */
    visibleFields?: string[];
    /** The one field shown as a bold right-aligned stat (e.g. price), its `label` used as the small uppercase caption under it. */
    statField?: string;
  };
};

function formatFieldValue(
  format: FieldFormat,
  value: unknown,
  item: Record<string, unknown>
): ReactNode {
  switch (format.type) {
    case 'text':
      return value == null ? '' : String(value);
    case 'fallback':
      return value ? String(value) : format.fallback;
    case 'relationName': {
      const relation = value as { name?: unknown } | null | undefined;
      return relation?.name ? String(relation.name) : format.fallback;
    }
    case 'enum': {
      const key = value == null ? '' : String(value);
      return format.labels[key] ?? format.fallback ?? key;
    }
    case 'boolean':
      return value ? format.trueLabel : (format.falseLabel ?? '');
    case 'named':
      return NAMED_FORMATTERS[format.name]?.(value, item) ?? String(value ?? '');
    default:
      return String(value ?? '');
  }
}

function fieldTone(format: FieldFormat, value: unknown): ThemeTone {
  if (format.type !== 'enum') return 'muted';
  const key = value == null ? '' : String(value);
  return format.tones?.[key] ?? 'muted';
}

const CARD_CLASS =
  'rounded-[var(--ui-radius-card-compact,0.75rem)] border-[length:var(--ui-border-w-card,1px)] border-border shadow-[shadow:var(--ui-shadow-card,0_1px_3px_0_#0000001a,_0_1px_2px_-1px_#0000001a)] bg-card p-4';

// Mesma geometria do card real (título + badges + meta / preço à direita / botão) para a lista não
// "pular" quando os dados chegam. Larguras fixas (sem random) para não trocar entre renders.
const SKELETON_TITLE_WIDTHS = ['w-2/5', 'w-1/2', 'w-1/3'];

// Primeira carga: ainda não se sabe se vem lista ou estado vazio, então nada de cabeçalho, busca
// ou linhas de card — só uma superfície neutra que serve aos dois desfechos.
function InitialSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Carregando...</span>
      <div className={cn(CARD_CLASS, 'space-y-3 py-6')} aria-hidden="true">
        <div className="h-4 w-1/3 animate-pulse rounded-full bg-muted" />
        <div className="h-3 w-2/3 animate-pulse rounded-full bg-muted" />
        <div className="h-3 w-1/2 animate-pulse rounded-full bg-muted" />
      </div>
    </div>
  );
}

// Busca/troca de página: já se sabe que é lista, então imita as linhas de card.
function ListSkeleton({ rows }: { rows: number }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Carregando...</span>
      <ul className="grid gap-2.5">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className={CARD_CLASS} aria-hidden="true">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-3">
              <div className="min-w-0 space-y-2.5">
                <div
                  className={cn(
                    'h-4 animate-pulse rounded-full bg-muted',
                    SKELETON_TITLE_WIDTHS[i % SKELETON_TITLE_WIDTHS.length]
                  )}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <div className="h-4 w-16 animate-pulse rounded-full bg-muted" />
                  <div className="h-3 w-24 animate-pulse rounded-full bg-muted" />
                  <div className="h-3 w-20 animate-pulse rounded-full bg-muted" />
                </div>
              </div>
              <div className="space-y-1.5 sm:flex sm:flex-col sm:items-end">
                <div className="h-5 w-20 animate-pulse rounded-full bg-muted" />
                <div className="h-2.5 w-14 animate-pulse rounded-full bg-muted" />
              </div>
            </div>
            <div className="mt-3 flex sm:justify-end">
              <div className="h-8 w-full animate-pulse rounded-[var(--ui-radius-pill,0.375rem)] bg-muted sm:w-20" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ListBlock({ config }: { config: ListBlockConfig }) {
  const displayConfig = config.displayConfig;
  const Icon = (displayConfig?.icon && ICON_MAP[displayConfig.icon]) || Package;
  const singularName = displayConfig?.singularName || 'Item';
  const fields = displayConfig?.fields || {};
  const badgeFields = displayConfig?.badgeFields || [];
  const visibleFields = displayConfig?.visibleFields || [];
  const statField = displayConfig?.statField ? fields[displayConfig.statField] : undefined;
  const statFieldName = displayConfig?.statField;
  const ActionIcon = config.action.icon && ICON_MAP[ACTION_ICON_MAP[config.action.icon]];

  const [statusFilter, setStatusFilter] = useState(config.statusFilter?.defaultValue ?? '');
  // valor do switch por id depois de uma troca (o item da lista não é recarregado)
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [selectValues, setSelectValues] = useState<Record<string, string>>({});
  const selectFilters = config.selectFilters ?? [];
  const setSelectValue = (field: string, value: string) =>
    setSelectValues((prev) => {
      const next = { ...prev, [field]: value };
      // filho de um filtro que mudou volta para "todos" (a opção dele pode não existir mais)
      for (const f of selectFilters) if (f.dependsOn?.filter === field) next[f.field] = '';
      return next;
    });
  const fixedFilters = config.fixedFilters;
  const filters = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const [field, value] of Object.entries(fixedFilters ?? {})) {
      if (value) merged[field] = value;
    }
    for (const [field, value] of Object.entries(selectValues)) {
      if (value) merged[field] = value;
    }
    if (statusFilter) merged.status = statusFilter;
    return Object.keys(merged).length > 0 ? merged : undefined;
  }, [statusFilter, fixedFilters, selectValues]);
  const hasSelectFilter = Object.values(selectValues).some(Boolean);

  const {
    items,
    loading,
    error,
    search,
    setSearch,
    page,
    total,
    totalPages,
    goToPage,
    submitSearch,
    refresh,
  } = useTable({
    resource: config.resource,
    pageSize: config.pageSize ?? 10,
    // Sem coluna na config quem ordena é o servidor (`defaultOrder`): a config do recurso não vem ao navegador.
    orderBy: config.orderBy ?? null,
    orderDirection: config.orderDirection ?? 'desc',
    filters,
  });

  const isUnfiltered = !statusFilter && !search && !hasSelectFilter;
  // Nada cadastrado ainda (sem busca/filtro): a tela vira só o estado vazio — contagem "0 registros"
  // e barra de busca não ajudam em nada aqui e só poluem, principalmente no mobile.
  const isPristineEmpty = !loading && total === 0 && isUnfiltered;
  // Primeira carga (nada na tela ainda, sem busca/filtro): o resultado — lista ou vazio — é desconhecido.
  const isInitialLoad = loading && items.length === 0 && isUnfiltered;

  return (
    <div className="space-y-4">
      {isPristineEmpty || isInitialLoad ? null : (
        <>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              {config.title ? (
                <h2 className="text-base font-semibold text-foreground">{config.title}</h2>
              ) : null}
              {loading ? (
                <div
                  className="mt-1 h-3.5 w-20 animate-pulse rounded-full bg-muted"
                  aria-hidden="true"
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  {total === 1
                    ? `1 ${config.displayConfig?.pluralName ? singularName.toLowerCase() : 'registro'}`
                    : `${total} ${config.displayConfig?.pluralName ?? 'registros'}`}
                </p>
              )}
            </div>

            {config.createAction ? (
              <GatedCreateLink
                href={config.createAction.href}
                gateUserId={config.createGateUserId}
                gateAction={config.createGateAction}
                className={cn(buttonVariants({ size: 'sm' }), 'h-11 shrink-0 sm:h-9')}
              >
                <Plus className="h-3.5 w-3.5" />
                {config.createAction.label}
              </GatedCreateLink>
            ) : null}
          </div>

          <form
            onSubmit={(event) => void submitSearch(event)}
            className="flex items-center gap-2"
            role="search"
          >
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Buscar ${singularName.toLowerCase()}...`}
                aria-label={`Buscar ${singularName.toLowerCase()}`}
                className="pl-9"
              />
            </div>
            {config.statusFilter ? (
              <Button
                type="button"
                variant={statusFilter ? 'default' : 'outline'}
                aria-pressed={Boolean(statusFilter)}
                onClick={() =>
                  setStatusFilter(statusFilter ? '' : (config.statusFilter?.value ?? 'pending'))
                }
                className="shrink-0"
              >
                {config.statusFilter.label ?? 'Pendentes'}
              </Button>
            ) : null}
            <Button
              type="submit"
              variant="outline"
              className="shrink-0 px-3"
              aria-label="Buscar"
            >
              <Search className="h-4 w-4 sm:hidden" />
              <span className="hidden sm:inline">Buscar</span>
            </Button>
          </form>

          {selectFilters.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {selectFilters.map((f) => (
                <ListSelectFilterField
                  key={f.field}
                  filter={f}
                  value={selectValues[f.field] ?? ''}
                  parentValue={f.dependsOn ? (selectValues[f.dependsOn.filter] ?? '') : undefined}
                  onChange={(value) => setSelectValue(f.field, value)}
                />
              ))}
            </div>
          ) : null}
        </>
      )}

      {loading ? (
        isInitialLoad ? (
          <InitialSkeleton />
        ) : (
          <ListSkeleton rows={Math.min(items.length || 3, 3)} />
        )
      ) : error && items.length === 0 ? (
        <EmptyStateCard
          icon={Icon}
          title="Não deu para carregar"
          description={error}
          action={
            <Button type="button" variant="outline" onClick={() => void refresh()}>
              Tentar de novo
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyStateCard
          icon={Icon}
          title={
            config.emptyState && isUnfiltered
              ? (config.emptyState.message ?? `Nenhum ${singularName} cadastrado ainda.`)
              : (displayConfig?.notFoundMessage ?? `Nenhum ${singularName} encontrado`)
          }
          description={
            config.emptyState && isUnfiltered
              ? (config.emptyState.description ??
                `Cadastre seu primeiro ${singularName.toLowerCase()} para começar.`)
              : 'Ajuste a busca ou filtros.'
          }
          action={
            config.emptyState?.ctaHref && isUnfiltered ? (
              <GatedCreateLink
                href={config.emptyState.ctaHref}
                gateUserId={config.createGateUserId}
                gateAction={config.createGateAction}
                className={buttonVariants()}
              >
                <Plus className="h-4 w-4" />
                {config.emptyState.ctaLabel ?? `Criar ${singularName.toLowerCase()}`}
              </GatedCreateLink>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="grid gap-2.5">
            {(items as Record<string, unknown>[]).map((item) => (
              <li
                key={String(item.id)}
                data-off={
                  config.toggle && !(toggled[String(item.id)] ?? Boolean(item[config.toggle.field]))
                    ? ''
                    : undefined
                }
                className="group data-[off]:opacity-70 rounded-[var(--ui-radius-card-compact,0.75rem)] border-[length:var(--ui-border-w-card,1px)] border-border shadow-[shadow:var(--ui-shadow-card,0_1px_3px_0_#0000001a,_0_1px_2px_-1px_#0000001a)] bg-card p-4 transition-shadow duration-300 hover:border-brand/30 hover:shadow-[shadow:var(--ui-shadow-card-flat,0_1px_3px_0_#0000001a,_0_1px_2px_-1px_#0000001a)]"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-semibold leading-tight">
                      {String(item.title || item.name || 'Sem título')}
                    </h3>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {badgeFields.map((fieldName) => {
                        const field = fields[fieldName];
                        if (!field) return null;
                        const value = item[fieldName];
                        const label = formatFieldValue(field.format, value, item);
                        if (!label) return null;
                        const tone = fieldTone(field.format, value);
                        return (
                          <span
                            key={fieldName}
                            className={cn(
                              'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                              TONE_BADGE[tone]
                            )}
                          >
                            {label}
                          </span>
                        );
                      })}

                      {visibleFields.map((fieldName, idx) => {
                        const field = fields[fieldName];
                        if (!field) return null;
                        const value = item[fieldName];
                        const formatted = formatFieldValue(field.format, value, item);
                        const FieldIcon = field.icon ? ICON_MAP[field.icon] : undefined;
                        return (
                          <Fragment key={fieldName}>
                            {idx > 0 && <span className="text-border">·</span>}
                            <span className="inline-flex min-w-0 items-center gap-1">
                              {FieldIcon ? (
                                <FieldIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                              ) : null}
                              <span className="truncate">{formatted}</span>
                            </span>
                          </Fragment>
                        );
                      })}
                    </div>
                  </div>

                  {statField && statFieldName ? (
                    <div className="min-w-0 text-left sm:text-right">
                      <div className="text-base font-bold tabular-nums text-foreground">
                        {formatFieldValue(statField.format, item[statFieldName], item)}
                      </div>
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                        {statField.label}
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                  {config.toggle ? (
                    <RowToggle
                      resource={config.resource}
                      id={String(item.id)}
                      toggle={config.toggle}
                      checked={toggled[String(item.id)] ?? Boolean(item[config.toggle.field])}
                      onChange={(value) =>
                        setToggled((prev) => ({ ...prev, [String(item.id)]: value }))
                      }
                    />
                  ) : null}
                  {config.secondaryAction &&
                  Object.entries(config.secondaryAction.showWhen ?? {}).every(
                    ([k, v]) => (config.toggle?.field === k ? (toggled[String(item.id)] ?? item[k]) : item[k]) === v,
                  ) ? (
                    <Link
                      href={config.secondaryAction.href.replace(/\{(\w+)\}/g, (_, f: string) => encodeURIComponent(String(item[f] ?? '')))}
                      className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), 'h-11 w-full justify-center text-sm sm:h-9 sm:w-auto')}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {config.secondaryAction.label}
                    </Link>
                  ) : null}
                  <Link
                    href={`${config.action.hrefBase}/${item.id}`}
                    className={cn(
                      config.action.variant === 'outline'
                        ? cn(
                            buttonVariants({ size: 'sm', variant: 'outline' }),
                            'h-11 w-full justify-center text-sm sm:h-10 sm:w-auto'
                          )
                        : cn(
                            buttonVariants({ size: 'sm' }),
                            'h-8 w-full justify-center bg-brand text-xs text-brand-foreground shadow-md shadow-brand/25 transition-[background-color,box-shadow] duration-300 hover:bg-brand/90 hover:shadow-lg hover:shadow-brand/30 sm:w-auto'
                          )
                    )}
                  >
                    {ActionIcon ? <ActionIcon className="h-3.5 w-3.5" /> : null}
                    {config.action.label}
                  </Link>
                </div>
              </li>
            ))}
          </ul>

          {/* Uma página só: sem "Página 1 de 1 · Anterior · Próxima" (só ruído). */}
          {totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-border pt-3">
            <p className="text-xs text-muted-foreground">
              Página {page} de {totalPages || 1}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void goToPage(page - 1)}
                disabled={page <= 1 || loading}
              >
                Anterior
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void goToPage(page + 1)}
                disabled={totalPages === 0 || page >= totalPages || loading}
              >
                Próxima
              </Button>
            </div>
          </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Switch de uma linha: troca na hora (otimista), grava `{ [column]: valor }` e volta atrás se a
 * rota recusar. Fica antes do botão de ação; no mobile ocupa a linha toda, como o botão.
 */
function RowToggle({
  resource,
  id,
  toggle,
  checked,
  onChange,
}: {
  resource: string;
  id: string;
  toggle: NonNullable<ListBlockConfig['toggle']>;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const [saving, setSaving] = useState(false);
  const switchId = `toggle-${resource}-${id}`;

  async function change(value: boolean) {
    onChange(value);
    setSaving(true);
    try {
      const res = await fetch(`/api/resources/${resource}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [toggle.column ?? toggle.field]: value }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(data.message || 'Não foi possível salvar.');
      }
      const message = value ? toggle.onMessage : toggle.offMessage;
      if (message) toast.success(message);
    } catch (err) {
      onChange(!value);
      toast.error(err instanceof Error ? err.message : 'Não foi possível salvar.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <label
      htmlFor={switchId}
      className="inline-flex min-h-8 cursor-pointer items-center justify-between gap-2 rounded-md px-1 text-xs font-medium text-muted-foreground sm:mr-auto sm:justify-start"
    >
      <Switch
        id={switchId}
        checked={checked}
        disabled={saving}
        onCheckedChange={(value) => void change(value)}
        className="order-last sm:order-first"
      />
      <span>{checked ? toggle.onLabel : toggle.offLabel}</span>
    </label>
  );
}

/** Um dropdown de `selectFilters`: opções do recurso, com "todos" (valor vazio) no topo. */
function ListSelectFilterField({
  filter,
  value,
  parentValue,
  onChange,
}: {
  filter: ListSelectFilter;
  value: string;
  parentValue?: string;
  onChange: (value: string) => void;
}) {
  const labelField = filter.labelField ?? 'name';
  const { options } = useResourceOptions({
    resource: filter.resource,
    labelField,
    filter:
      filter.dependsOn && parentValue ? { [filter.dependsOn.optionField]: parentValue } : undefined,
  });
  const selectOptions = useMemo(
    () => [
      { value: '', label: filter.label },
      ...options
        .map((o) => ({ value: String(o.id), label: String(o[labelField] ?? o.id) }))
        .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR')),
    ],
    [options, labelField, filter.label]
  );

  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={selectOptions}
      placeholder={filter.label}
      searchable={selectOptions.length > 8}
    />
  );
}
