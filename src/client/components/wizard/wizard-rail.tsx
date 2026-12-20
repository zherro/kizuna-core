'use client';

import { Check } from 'lucide-react';
import { cn } from '../../../lib/utils';

export type WizardRailStep = {
  label: string;
  /**
   * Resultado do `WizardStep.isComplete` do passo. `undefined` (passo sem predicado) = ✓ pela
   * posição (passo antes do atual), como sempre foi.
   */
  complete?: boolean;
};

/** `incomplete` = passo já passado cujo `isComplete` disse que ainda falta algo. */
export type WizardRailStatus = 'done' | 'incomplete' | 'current' | 'todo';

/** Rótulo acessível do marcador de passo passado e incompleto. */
export const WIZARD_STEP_INCOMPLETE_LABEL = 'incompleto';

/**
 * Situação de um passo no rail/seletor (`n` e `current` 1-based). Sem `complete` (passo sem
 * `isComplete`): ✓ pela posição. Com `complete`: ✓ quando completo; passado e incompleto vira
 * `incomplete` (marcador neutro, não ✓); à frente e incompleto segue `todo`.
 */
export function railStepStatus(n: number, current: number, complete?: boolean): WizardRailStatus {
  if (n === current) return 'current';
  if (complete === undefined) return n < current ? 'done' : 'todo';
  if (complete) return 'done';
  return n < current ? 'incomplete' : 'todo';
}

function Disc({ status, n }: { status: WizardRailStatus; n: number }) {
  return (
    <span
      className={cn(
        'grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors',
        status === 'done' && 'bg-primary text-primary-foreground',
        status === 'incomplete' &&
          'border border-dashed border-muted-foreground/60 bg-background text-muted-foreground',
        status === 'current' && 'wz-disc-current bg-background text-primary',
        status === 'todo' && 'bg-muted text-muted-foreground'
      )}
      {...(status === 'incomplete'
        ? { role: 'img', 'aria-label': WIZARD_STEP_INCOMPLETE_LABEL, title: 'Incompleto' }
        : {})}
      data-wz-step-status={status === 'incomplete' ? 'incomplete' : undefined}
    >
      {status === 'done' ? <Check className="h-3.5 w-3.5" /> : n}
    </span>
  );
}

/** Vertical, clickable step list — desktop only (the narrow left column of the wizard). */
export function WizardRail({
  steps,
  current,
  furthest,
  onJump,
}: {
  steps: WizardRailStep[];
  current: number;
  furthest: number;
  onJump: (step: number) => void;
}) {
  return (
    <nav aria-label="Etapas">
      <ol className="space-y-0.5">
        {steps.map((step, index) => {
          const n = index + 1;
          const status = railStepStatus(n, current, step.complete);
          const reachable = n <= furthest && n !== current;

          return (
            <li key={step.label}>
              <button
                type="button"
                disabled={!reachable}
                aria-current={status === 'current' ? 'step' : undefined}
                onClick={() => reachable && onJump(n)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors',
                  reachable && 'hover:bg-muted/70',
                  status === 'current' ? 'font-semibold text-foreground' : 'text-muted-foreground',
                  !reachable && status !== 'current' && 'cursor-default'
                )}
              >
                <Disc status={status} n={n} />
                <span className="min-w-0 flex-1 truncate">{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
