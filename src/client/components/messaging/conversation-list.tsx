'use client';
import { RefreshCw, UserRound } from 'lucide-react';
import type { ChatConversationSummary } from '../../../types';
import { cn } from '../../../lib/utils';
import { MessageSourceBadge } from './message-source-badge';

/** Hoje: "14:05"; ontem: "Ontem"; antes: "28/11". */
function quando(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(hoje);
  ontem.setDate(hoje.getDate() - 1);
  if (d.toDateString() === hoje.toDateString()) {
    return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(d);
  }
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' }).format(d);
}

/** Iniciais do nome ("Ana Souza" → "AS"); nome sem letra no começo (celular mascarado) → null. */
export function iniciais(nome: string | null | undefined): string | null {
  const partes = (nome ?? '').trim().split(/\s+/).filter(Boolean);
  if (!partes[0] || !/^\p{L}/u.test(partes[0])) return null;
  const segunda = partes.length > 1 && /^\p{L}/u.test(partes[partes.length - 1]!) ? partes[partes.length - 1]![0] : '';
  return (partes[0][0]! + (segunda ?? '')).toUpperCase();
}

export function AvatarIniciais({
  nome,
  className,
}: {
  nome: string | null | undefined;
  className?: string;
}) {
  const ini = iniciais(nome);
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-primary/10 font-medium text-primary',
        className
      )}
    >
      {ini ?? <UserRound className="h-1/2 w-1/2" />}
    </span>
  );
}

export function ConversationList({
  items,
  activeUid,
  loading,
  onSelect,
  onRefresh,
}: {
  items: ChatConversationSummary[];
  activeUid: string | null;
  loading: boolean;
  onSelect: (uid: string) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[var(--ui-radius-card,1rem)] border-[length:var(--ui-border-w-card,1px)] border-border shadow-[shadow:var(--ui-shadow-item,0_0_#0000)] bg-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-1.5">
        <span className="text-[0.9375rem] font-medium">Conversas</span>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Atualizar conversas"
          className="-mr-2 grid size-11 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {/* Primeira carga: linhas no formato das conversas, não um "Carregando…" solto. */}
        {loading && items.length === 0 ? (
          <div aria-busy="true" aria-label="Carregando as conversas" className="space-y-1">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2 py-2.5">
                <span className="size-11 shrink-0 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                <span className="flex-1 space-y-2">
                  <span className="block h-3.5 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                  <span className="block h-3 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {!loading && items.length === 0 ? (
          <p className="p-3 text-[0.9375rem] text-muted-foreground">Nenhuma conversa ainda.</p>
        ) : null}
        <ul className="space-y-0.5">
          {items.map((c) => {
            const naoLida = c.unreadCount > 0;
            const ativa = c.uid === activeUid;
            return (
              <li key={c.uid}>
                <button
                  type="button"
                  onClick={() => onSelect(c.uid)}
                  aria-current={ativa ? 'true' : undefined}
                  className={cn(
                    'flex min-h-16 w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition',
                    ativa ? 'bg-primary/10' : 'hover:bg-muted/50'
                  )}
                >
                  <AvatarIniciais nome={c.other?.displayName} className="size-11 text-[0.9375rem]" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'line-clamp-1 text-[0.9375rem]',
                          naoLida ? 'font-semibold' : 'font-medium'
                        )}
                      >
                        {c.other?.displayName ?? 'Conversa'}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 text-[0.8125rem]',
                          naoLida ? 'font-medium text-primary' : 'text-muted-foreground'
                        )}
                      >
                        {quando(c.lastMessageAt)}
                      </span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span
                        className={cn(
                          'line-clamp-1 flex-1 text-[0.875rem]',
                          naoLida ? 'text-foreground' : 'text-muted-foreground'
                        )}
                      >
                        {c.lastMessagePreview ?? '—'}
                      </span>
                      {naoLida ? (
                        <span
                          className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[0.75rem] font-semibold text-primary-foreground"
                          aria-label={`${c.unreadCount} não lidas`}
                        >
                          {c.unreadCount}
                        </span>
                      ) : null}
                    </span>
                    {c.lastMessageSource && c.lastMessageSource !== 'platform' ? (
                      <MessageSourceBadge source={c.lastMessageSource} />
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
