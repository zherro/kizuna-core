'use client';

import Link from 'next/link';
import { CircleCheckBig } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { buttonVariants } from '../ui/button';
import type { WizardCompletion } from './types';

/**
 * Fim do wizard: o que acontece agora e para onde ir (ver `WizardProps.completion`). Uma tela
 * cheia simples, com a ação principal larga no celular.
 */
export function WizardDone({ title, description, primary, secondary }: WizardCompletion) {
  return (
    <div className="flex min-h-[70svh] flex-1 items-center justify-center px-4 py-10">
      <section
        role="status"
        aria-live="polite"
        data-wz-done
        className="flex w-full max-w-md flex-col items-center gap-4 text-center"
      >
        <span className="grid size-16 place-items-center rounded-full bg-primary/10 text-primary">
          <CircleCheckBig className="size-8" aria-hidden="true" />
        </span>
        <h1 className="font-display text-2xl font-semibold leading-tight text-foreground">
          {title}
        </h1>
        {description ? (
          <p className="text-base leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
        <div className="mt-2 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          <Link
            href={primary.href}
            className={cn(buttonVariants({ size: 'lg' }), 'h-12 w-full text-base sm:w-auto')}
          >
            {primary.label}
          </Link>
          {secondary ? (
            <Link
              href={secondary.href}
              className={cn(
                buttonVariants({ size: 'lg', variant: 'outline' }),
                'h-12 w-full text-base sm:w-auto'
              )}
            >
              {secondary.label}
            </Link>
          ) : null}
        </div>
      </section>
    </div>
  );
}

export default WizardDone;
