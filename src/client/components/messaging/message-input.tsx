'use client';
import { useState } from 'react';
import { SendHorizonal } from 'lucide-react';

export function MessageInput({
  disabled,
  onSend,
}: {
  disabled?: boolean;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t);
    setText('');
  };
  return (
    <form
      // Respeita a barra do iPhone (safe-area) para o botão de enviar não ficar embaixo dela.
      className="flex items-end gap-2 border-t border-border bg-background px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        rows={1}
        placeholder="Escreva sua mensagem"
        aria-label="Mensagem"
        // 16 px: abaixo disso o iPhone dá zoom ao tocar no campo.
        className="max-h-32 min-h-11 flex-1 resize-none rounded-3xl border border-input bg-card px-4 py-2.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button
        type="submit"
        disabled={disabled || !text.trim()}
        aria-label="Enviar mensagem"
        className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
      >
        <SendHorizonal className="h-5 w-5" />
      </button>
    </form>
  );
}
