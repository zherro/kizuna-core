'use client';
import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { ChatConversationSummary, ChatMessage } from '../../../types';
import { useConversationMessages } from './use-conversation-messages';
import { MessageList } from './message-list';
import { MessageListSkeleton } from './message-list-skeleton';
import { MessageInput } from './message-input';
import { AvatarIniciais } from './conversation-list';

export function ChatWindow({
  conversation,
  me,
  onBack,
  renderContextBanner,
  renderHeaderActions,
  renderComposer,
  onReportMessage,
}: {
  conversation: ChatConversationSummary;
  me: string;
  onBack?: () => void;
  renderContextBanner?: (conversation: ChatConversationSummary) => ReactNode;
  /** Ações à direita do nome (ex.: bloquear, denunciar). */
  renderHeaderActions?: (conversation: ChatConversationSummary) => ReactNode;
  /** Envolve a caixa de envio: o app pode trocá-la por um aviso. */
  renderComposer?: (conversation: ChatConversationSummary, input: ReactNode) => ReactNode;
  onReportMessage?: (message: ChatMessage) => void;
}) {
  const { messages, status, hasMore, sending, loadOlder, send, retry } = useConversationMessages(
    conversation.uid
  );

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[var(--ui-radius-card,1rem)] border-[length:var(--ui-border-w-card,1px)] border-border shadow-[shadow:var(--ui-shadow-item,0_0_#0000)] bg-card">
      <div className="flex items-center gap-2 border-b border-border px-2 py-1.5 lg:px-4">
        {onBack && (
          // Alvo de 44 px: no celular é o único jeito de voltar à lista.
          <button
            type="button"
            onClick={onBack}
            aria-label="Voltar para as conversas"
            className="grid size-11 shrink-0 place-items-center rounded-full text-foreground transition hover:bg-muted lg:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <AvatarIniciais nome={conversation.other?.displayName} className="size-9 text-sm" />
        <p className="line-clamp-1 min-w-0 flex-1 text-[0.9375rem] font-medium">
          {conversation.other?.displayName ?? 'Conversa'}
        </p>
        {renderHeaderActions?.(conversation)}
      </div>

      {renderContextBanner ? renderContextBanner(conversation) : null}

      {status === 'error' ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          Não foi possível carregar as mensagens.
        </div>
      ) : status === 'loading' || status === 'idle' ? (
        <MessageListSkeleton />
      ) : (
        <MessageList
          messages={messages}
          me={me}
          hasMore={hasMore}
          onLoadOlder={loadOlder}
          onRetry={retry}
          onReport={onReportMessage}
        />
      )}

      {renderComposer ? (
        renderComposer(conversation, <MessageInput disabled={sending} onSend={send} />)
      ) : (
        <MessageInput disabled={sending} onSend={send} />
      )}
    </div>
  );
}
