import type { ButtonHTMLAttributes } from 'react';
import { X } from 'lucide-react';
import { cn } from '../../../lib/utils';

/**
 * Botão "X" de modal, gaveta e painel lateral: círculo de 44 px, igual em todos. A cor aqui é neutra;
 * o app troca a de todos de uma vez pela classe `botao-fechar` no CSS dele.
 */
export function CloseButton({
  className,
  'aria-label': label = 'Fechar',
  ...props
}: Readonly<Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>>) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        'botao-fechar grid size-11 shrink-0 place-items-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
        className
      )}
      {...props}
    >
      <X className="size-5" aria-hidden />
    </button>
  );
}
