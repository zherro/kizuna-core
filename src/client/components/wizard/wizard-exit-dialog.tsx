'use client';

import { useEffect } from 'react';
import { Button } from '../ui/button';
import type { WizardExitDraftMessages } from './types';

const DEFAULTS: Required<WizardExitDraftMessages> = {
  title: 'Sair agora?',
  description: 'O que você já preencheu fica salvo como rascunho. Você continua de onde parou.',
  keep: 'Sair e continuar depois',
  discard: 'Sair e descartar',
  stay: 'Voltar ao formulário',
  discarding: 'Descartando...',
  discardError: 'Não deu para descartar agora. Tente de novo.',
};

/**
 * "Sair" de um wizard que já tem um rascunho salvo: continuar depois (o rascunho fica), descartar
 * de verdade (apaga) ou voltar ao formulário. Três saídas claras — o `window.confirm` só tem duas.
 */
export function WizardExitDialog({
  open,
  busy,
  error,
  messages,
  onKeep,
  onDiscard,
  onStay,
}: {
  open: boolean;
  busy: boolean;
  error?: string | null;
  messages?: WizardExitDraftMessages;
  onKeep: () => void;
  onDiscard: () => void;
  onStay: () => void;
}) {
  const t = { ...DEFAULTS, ...(messages ?? {}) };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onStay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onStay]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 px-4 pb-4 backdrop-blur-sm sm:items-center sm:pb-0"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onStay();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="wz-exit-title"
        aria-describedby="wz-exit-desc"
        data-wz-exit
        className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-[var(--shadow-soft-3,0_10px_30px_-10px_#0000004d)]"
      >
        <h2 id="wz-exit-title" className="text-lg font-semibold text-foreground">
          {t.title}
        </h2>
        <p id="wz-exit-desc" className="mt-1 text-[15px] leading-snug text-muted-foreground">
          {t.description}
        </p>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex flex-col gap-2">
          <Button type="button" className="h-12 text-base" onClick={onKeep} disabled={busy}>
            {t.keep}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-12 text-base text-destructive"
            onClick={onDiscard}
            disabled={busy}
          >
            {busy ? t.discarding : t.discard}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-11 text-base"
            onClick={onStay}
            disabled={busy}
          >
            {t.stay}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default WizardExitDialog;
