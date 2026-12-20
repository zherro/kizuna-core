'use client';
import { useState, type ReactNode } from 'react';
import { useAuth } from '../../providers/auth-provider';
import { useConversations } from './use-conversations';
import { ConversationList } from './conversation-list';
import { ChatWindow } from './chat-window';
import type { ChatConversationSummary, ChatMessage } from '../../../types';

function initialActiveUid(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('c');
}

export function ChatShell({
  renderContextBanner,
  renderHeaderActions,
  renderComposer,
  onReportMessage,
  initialItems,
  initialActiveUid: initialActiveUidProp,
}: {
  renderContextBanner?: (conversation: ChatConversationSummary) => ReactNode;
  renderHeaderActions?: (conversation: ChatConversationSummary) => ReactNode;
  renderComposer?: (conversation: ChatConversationSummary, input: ReactNode) => ReactNode;
  onReportMessage?: (message: ChatMessage) => void;
  /** 1ª página de conversas lida no servidor: a lista abre sem "carregando". */
  initialItems?: ChatConversationSummary[];
  /**
   * Conversa aberta pelo `?c=` lida no servidor. Junto com `initialItems` é obrigatória para o
   * servidor e o navegador desenharem a mesma coisa (sem ela, o servidor mostrava a lista e o
   * navegador a conversa — erro de hidratação). Sem `initialItems`, o `?c=` é lido no navegador.
   */
  initialActiveUid?: string | null;
} = {}) {
  const { user } = useAuth();
  const { items, loading, refresh, markReadLocally } = useConversations(initialItems);
  const [activeUid, setActiveUid] = useState<string | null>(() =>
    initialActiveUidProp !== undefined ? initialActiveUidProp : initialActiveUid()
  );

  const active = items.find((x) => x.uid === activeUid) ?? null;

  const select = (uid: string) => {
    setActiveUid(uid);
    markReadLocally(uid);
    const url = new URL(window.location.href);
    url.searchParams.set('c', uid);
    window.history.replaceState(null, '', url);
  };

  const me = user?.user_id ?? '';

  return (
    // flex + min-h-0 (não grid com altura fixa) para o ChatWindow herdar a altura real
    // do container e manter o input de envio sempre colado embaixo, no desktop e no mobile.
    // Requer que o pai seja uma coluna flex com altura definida (ver page da tela de chat).
    <div className="flex min-h-0 flex-1 gap-4">
      <div
        className={
          'min-h-0 w-full lg:w-[340px] lg:shrink-0 ' + (active ? 'hidden lg:block' : 'block')
        }
      >
        <ConversationList
          items={items}
          activeUid={activeUid}
          loading={loading}
          onSelect={select}
          onRefresh={refresh}
        />
      </div>
      <div className={'min-h-0 min-w-0 flex-1 ' + (active ? 'block' : 'hidden lg:block')}>
        {active ? (
          <ChatWindow
            conversation={active}
            me={me}
            onBack={() => setActiveUid(null)}
            renderContextBanner={renderContextBanner}
            renderHeaderActions={renderHeaderActions}
            renderComposer={renderComposer}
            onReportMessage={onReportMessage}
          />
        ) : (
          <div className="hidden h-full items-center justify-center rounded-[var(--ui-radius-card,1rem)] border-[length:var(--ui-border-w-card,1px)] border-border shadow-[shadow:var(--ui-shadow-item,0_0_#0000)] bg-card text-sm text-muted-foreground lg:flex">
            Escolha uma conversa para ler
          </div>
        )}
      </div>
    </div>
  );
}
