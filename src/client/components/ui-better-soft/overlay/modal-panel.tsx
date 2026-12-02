'use client';
// soft-theme: bottom sheet via var(--ui-*) (globals.css) — classic/soft via data-ui-style

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../../../lib/utils';

type ModalPanelProps = {
  open: boolean;
  onClose: () => void;
  /** Sem `title`, o painel não renderiza cabeçalho — quem chama monta o próprio topo em `children`. */
  title?: string;
  description?: string;
  icon?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  footerFixed?: boolean;
  headerFixed?: boolean;
  /**
   * Wide variant: panel takes at least 90% of the viewport width, and drops to
   * true fullscreen below a 500px viewport. Default keeps the `sm:max-w-lg` cap.
   */
  wide?: boolean;
  /**
   * `side` (padrão) desliza da direita, mesmo formato do Sheet. `bottom-sheet` ancora embaixo,
   * sem drag handle — para o vocabulário soft de telas mobile.
   */
  anchor?: 'side' | 'bottom-sheet';
  /**
   * When `false`, the panel never closes on its own: a backdrop click is
   * ignored and ESC does nothing. Only the explicit X button (and whatever the
   * parent renders in `footer`) call `onClose`, so the parent can guard against
   * discarding unsaved changes. Default `true` — the original click-outside /
   * ESC-to-close behavior, unchanged for every existing caller.
   */
  dismissible?: boolean;
};

/**
 * Side panel that slides in from the right — same shape as shadcn's Sheet
 * (used e.g. by the ausencias-style reference page), rebuilt without a radix
 * dependency: a fixed backdrop + a fixed `inset-y-0 right-0` panel, full
 * width on mobile and capped at `sm:max-w-lg`, sliding in via a plain
 * transform transition.
 */
export function ModalPanel({
  open,
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  footerFixed = false,
  headerFixed = false,
  wide = false,
  anchor = 'side',
  dismissible = true,
}: Readonly<ModalPanelProps>) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [entered, setEntered] = useState(false);
  const isBottomSheet = anchor === 'bottom-sheet';

  useEffect(() => {
    if (!open) {
      setEntered(false);
      return;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    if (!dismissible) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, dismissible]);

  // Página atrás não rola enquanto o painel está aberto (a roda do mouse fica no painel).
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  // Portal no <body>: quem chama pode estar dentro de um ancestral `sticky`/`transform` (ex.: cartão
  // lateral do anúncio), que prende o `fixed`/`z-50` num contexto de empilhamento — aí o resto da
  // página e o cabeçalho do site pintam por cima do painel.
  return createPortal(
    <div
      ref={overlayRef}
      onClick={(event) => {
        if (dismissible && event.target === overlayRef.current) onClose();
      }}
      className={cn(
        'fixed inset-0 z-50 transition-opacity duration-300',
        isBottomSheet
          ? 'flex items-end justify-center bg-foreground/40 px-4 pb-4'
          : 'bg-black/40 backdrop-blur-sm',
        entered ? 'opacity-100' : 'opacity-0'
      )}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={
          isBottomSheet
            ? cn(
                'w-full max-w-md rounded-[var(--ui-radius-sheet-top,1rem)] border-[length:var(--ui-border-w-card,1px)] border-border bg-[color:var(--ui-card-bg,var(--background))] p-5 shadow-[shadow:var(--ui-shadow-sheet,0_10px_15px_-3px_#0000001a,_0_4px_6px_-4px_#0000001a)]',
                'transition-transform duration-300 ease-out',
                entered ? 'translate-y-0' : 'translate-y-full'
              )
            : cn(
                'fixed inset-y-0 right-0 flex h-full w-full flex-col overflow-y-auto border-l border-border bg-background shadow-xl transition-transform duration-300 ease-out',
                wide ? 'min-[500px]:w-[90vw]' : 'sm:max-w-lg',
                entered ? 'translate-x-0' : 'translate-x-full'
              )
        }
      >
        {title ? (
          <div
            className={cn(
              headerFixed && 'sticky top-0 z-40 bg-background/40 backdrop-blur',
              'flex items-start justify-between gap-3',
              isBottomSheet ? 'mb-4' : 'border-b border-border px-5 py-4'
            )}
          >
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold">
                {icon}
                {title}
              </h2>
              {description ? (
                <p className="mt-1 text-sm text-muted-foreground">{description}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="-m-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        ) : null}

        <div className={isBottomSheet ? 'flex-1' : 'flex-1 px-5 py-4'}>{children}</div>

        {footer ? (
          <div
            className={cn(
              footerFixed && 'sticky bottom-0 z-40 bg-background/40 backdrop-blur',
              'flex flex-wrap justify-end gap-2',
              isBottomSheet ? 'mt-4' : 'border-t border-border px-5 py-4'
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}
