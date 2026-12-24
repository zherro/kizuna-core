'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ChevronRight, MessageSquareText, RotateCw, Search } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { useTable } from '../../hooks/use-table';
import { RatingDisplay } from './rating-display';
import type { ReviewModerationTableConfig, ReviewStatus } from './types';

type ModerationRow = Record<string, unknown>;

/** Opção de filtro por domínio (rótulo em linguagem do operador, ex.: "Anúncios"). */
type DomainOption = { id: string; label: string };

/**
 * `domainOptions` é extra do bloco (dado serializável, cruza a fronteira RSC): quando vem, vira uma
 * fileira de botões "Todos / <rótulo>…" e os rótulos aparecem em cada linha. Sem ele não há filtro
 * de domínio na tela (só o `config.domain` fixo, se houver).
 */
type TableConfig = ReviewModerationTableConfig & { domainOptions?: DomainOption[] };

// i18n(track-e): reviews.moderation.table.*
const STATUS_INFO: Record<ReviewStatus, { label: string; filter: string; cor: string }> = {
  pending: { label: 'Para analisar', filter: 'Para analisar', cor: 'var(--warning)' },
  published: { label: 'No ar', filter: 'No ar', cor: 'var(--success)' },
  hidden: { label: 'Escondida', filter: 'Escondidas', cor: 'var(--muted-foreground)' },
  rejected: { label: 'Recusada', filter: 'Recusadas', cor: 'var(--destructive)' },
};

const STATUS_FILTERS: Array<'' | ReviewStatus> = ['', 'pending', 'published', 'hidden', 'rejected'];

/** Superfície leve: no celular a linha fica solta; de `sm` para cima, cartão com sombra nível 1. */
const CARD = 'bg-card shadow-[var(--shadow-soft-1,0_1px_2px_rgb(0_0_0/0.08))]';

/** Chip de status: fundo e texto via color-mix (o rótulo é o sinal, a cor só reforça). */
function reviewStatusChipStyle(cor: string): CSSProperties {
  return {
    backgroundColor: `color-mix(in oklch, ${cor} 16%, transparent)`,
    color: `color-mix(in oklch, ${cor} 50%, var(--foreground))`,
  };
}

function str(row: ModerationRow, ...keys: string[]): string {
  for (const key of keys) {
    const v = row[key];
    if (v !== undefined && v !== null && v !== '') return String(v);
  }
  return '';
}

function formatDate(raw: string): string {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR');
}

/**
 * Bespoke screen-engine block (`review-moderation`). Lists `reviews` for moderators via
 * `useTable`, with status buttons, optional domain buttons (`domainOptions`) and a comment search.
 * Each row is a link to `${hrefBase}/${id}`. `config` is plain serializable data only.
 *
 * O filtro por período saiu: a rota genérica só faz `filter.<col>` = igualdade, então
 * `created_at.gte` virava erro do PostgREST. O campo livre "ID de referência" também saiu (o
 * operador não sabe ids; a busca por comentário cobre o caso de achar uma avaliação).
 */
export function ReviewModerationTable({ config = {} }: Readonly<{ config?: TableConfig }>) {
  const hrefBase = config.hrefBase ?? '/painel/administracao/avaliacoes';
  const domainOptions = useMemo(() => config.domainOptions ?? [], [config.domainOptions]);
  const domainLabel = useMemo(
    () => new Map(domainOptions.map((o) => [o.id, o.label])),
    [domainOptions]
  );
  const [status, setStatus] = useState<'' | ReviewStatus>('');
  const [domain, setDomain] = useState(config.domain ?? '');

  const filters = useMemo(() => {
    const merged: Record<string, string> = {};
    if (status) merged.status = status;
    if (domain) merged.domain = domain;
    return Object.keys(merged).length ? merged : undefined;
  }, [status, domain]);

  const table = useTable<ModerationRow>({
    resource: 'reviews',
    pageSize: config.pageSize ?? 20,
    orderBy: 'created_at',
    orderDirection: 'desc',
    filters,
  });

  const { goToPage } = table;
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void goToPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const filtering = Boolean(status || (domain && domain !== config.domain) || table.search.trim());

  return (
    <div className="space-y-4">
      {config.title ? (
        <h2 className="font-titulo text-lg font-medium text-foreground">{config.title}</h2>
      ) : null}

      <form {...table.searchFormProps} role="search" className="relative">
        <label htmlFor="busca-avaliacoes" className="sr-only">
          Buscar no comentário
        </label>
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          id="busca-avaliacoes"
          type="search"
          inputMode="search"
          autoComplete="off"
          {...table.searchInputProps}
          placeholder="Buscar no comentário"
          className={cn(
            'h-12 w-full rounded-[var(--ui-radius-card-sm,0.5rem)] pl-10 pr-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
            CARD
          )}
        />
      </form>

      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
        <div className="flex w-max gap-2" role="group" aria-label="Situação da avaliação">
          {STATUS_FILTERS.map((s) => {
            const active = s === status;
            return (
              <button
                key={s || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => setStatus(s)}
                className={cn(
                  'min-h-11 rounded-full px-4 text-[0.9375rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                  active ? 'bg-primary text-primary-foreground' : cn('text-foreground', CARD)
                )}
              >
                {s ? STATUS_INFO[s].filter : 'Todas'}
              </button>
            );
          })}
        </div>
      </div>

      {domainOptions.length > 0 && !config.domain ? (
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
          <div className="flex w-max gap-2" role="group" aria-label="Onde foi feita">
            {[{ id: '', label: 'Tudo' }, ...domainOptions].map((o) => {
              const active = o.id === domain;
              return (
                <button
                  key={o.id || 'all'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDomain(o.id)}
                  className={cn(
                    'min-h-11 rounded-full px-4 text-[0.9375rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                    active ? 'bg-foreground text-background' : cn('text-foreground', CARD)
                  )}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {table.loading ? (
        <ul className="grid gap-1 sm:gap-2" aria-busy="true" aria-label="Carregando as avaliações">
          {[0, 1, 2, 3].map((i) => (
            <li
              key={i}
              className="h-[5.25rem] animate-pulse rounded-[var(--ui-radius-card-sm,0.5rem)] bg-muted/60 motion-reduce:animate-none"
            />
          ))}
        </ul>
      ) : table.error ? (
        <div
          role="alert"
          className={cn('rounded-[var(--ui-radius-card-sm,0.5rem)] p-5', CARD)}
        >
          <p className="text-base font-medium text-foreground">
            Não deu para carregar as avaliações agora.
          </p>
          <p className="mt-1 text-[0.9375rem] text-muted-foreground">
            Confira a internet e tente de novo. Nada foi alterado.
          </p>
          <button
            type="button"
            onClick={() => void table.refresh()}
            className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-[0.9375rem] font-medium text-primary-foreground"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Tentar de novo
          </button>
        </div>
      ) : table.items.length === 0 ? (
        <div
          className={cn(
            'flex items-start gap-3 rounded-[var(--ui-radius-card-sm,0.5rem)] p-5',
            CARD
          )}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
            <MessageSquareText className="size-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-base font-medium text-foreground">
              {filtering ? 'Nenhuma avaliação com esse filtro' : 'Ainda não há avaliações'}
            </p>
            <p className="mt-0.5 text-[0.9375rem] text-muted-foreground">
              {filtering
                ? 'Troque a situação ou apague a busca para ver as outras.'
                : 'Quando um cliente avaliar um serviço, a avaliação aparece aqui.'}
            </p>
          </div>
        </div>
      ) : (
        <ul className="grid gap-1 sm:gap-2">
          {table.items.map((row) => {
            const id = str(row, 'id');
            const rowStatus = (str(row, 'status') || 'published') as ReviewStatus;
            const info = STATUS_INFO[rowStatus] ?? {
              label: rowStatus,
              cor: 'var(--muted-foreground)',
            };
            const comment = str(row, 'comment');
            const rowDomain = str(row, 'domain');
            const meta = [
              str(row, 'authorName') || null,
              formatDate(str(row, 'createdAt', 'created_at')) || null,
              domainLabel.get(rowDomain) ?? null,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={id}>
                <Link
                  href={`${hrefBase}/${id}`}
                  className="flex min-h-16 items-center gap-3 rounded-[var(--ui-radius-card-sm,0.5rem)] py-3 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:bg-card sm:px-4 sm:shadow-[var(--shadow-soft-1,0_1px_2px_rgb(0_0_0/0.08))]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <RatingDisplay value={Number(str(row, 'rating') || 0)} size="md" />
                      <span
                        className="inline-flex items-center rounded-full px-2 py-0.5 text-[0.8125rem] font-medium"
                        style={reviewStatusChipStyle(info.cor)}
                      >
                        {info.label}
                      </span>
                    </span>
                    <span
                      className={cn(
                        'mt-1 line-clamp-2 text-[0.9375rem]',
                        comment ? 'text-foreground' : 'italic text-muted-foreground'
                      )}
                    >
                      {comment || 'Sem comentário, só a nota.'}
                    </span>
                    {meta ? (
                      <span className="mt-0.5 block truncate text-[0.8125rem] text-muted-foreground">
                        {meta}
                      </span>
                    ) : null}
                  </span>
                  <ChevronRight
                    className="h-5 w-5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="sr-only">Abrir avaliação</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {table.totalPages > 1 && !table.loading ? (
        <nav className="flex items-center justify-between gap-3 pt-1" aria-label="Páginas">
          <button
            type="button"
            disabled={!table.canGoPrevious}
            onClick={() => void table.goToPage(table.page - 1)}
            className={cn(
              'min-h-11 rounded-full px-5 text-[0.9375rem] font-medium text-foreground disabled:opacity-50',
              CARD
            )}
          >
            Anterior
          </button>
          <span className="text-[0.9375rem] text-muted-foreground">
            Página {table.page} de {table.totalPages}
          </span>
          <button
            type="button"
            disabled={!table.canGoNext}
            onClick={() => void table.goToPage(table.page + 1)}
            className={cn(
              'min-h-11 rounded-full px-5 text-[0.9375rem] font-medium text-foreground disabled:opacity-50',
              CARD
            )}
          >
            Próxima
          </button>
        </nav>
      ) : null}
    </div>
  );
}
