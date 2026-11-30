'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { resolveSteps } from './resolve-steps';
import { createResourcePersister, type ResourcePersister } from './persist-resource';
import type {
  WizardAssistant,
  WizardConfig,
  WizardEntities,
  WizardMode,
  WizardStep,
  WizardStepContext,
} from './types';

export interface UseWizardStateOptions<S> {
  config: WizardConfig<S>;
  mode: WizardMode;
  entities: WizardEntities;
  initialState: S;
  initialResourceId: string | null;
  /** Full resource record to seed the persister baseline (edit/review) so the first partial persist merges onto the real row instead of resetting unset columns. */
  initialRecord?: Record<string, unknown>;
  assistant?: WizardAssistant;
  /**
   * Abre no primeiro passo que ainda não deixa seguir (`canContinue` falso) em vez do primeiro —
   * ex.: retomar um rascunho de onde parou. Avaliado uma vez, na abertura.
   */
  resumeAtFirstIncomplete?: boolean;
}

export interface UseWizardStateReturn<S> {
  ctx: WizardStepContext<S>;
  steps: WizardStep<S>[];
  currentIndex: number;
  furthestIndex: number;
  state: S;
  patch: (p: Partial<S>) => void;
  resourceId: string | null;
  canContinue: boolean;
  isLastStep: boolean;
  submitting: boolean;
  error: string;
  goBack: () => void;
  goContinue: () => Promise<void>;
  /** `force` ignora o limite do passo mais avançado — só para desenvolvimento (pular direto a um passo). */
  jumpTo: (i: number, opts?: { force?: boolean }) => Promise<void>;
  /**
   * Vai ao passo `i` sem validar nem gravar (até o mais avançado já alcançado) — para o
   * "voltar"/"avançar" do navegador, que só reabre um passo já visto.
   */
  goTo: (i: number) => void;
  finish: () => Promise<{ ok: boolean; href: string | null }>;
}

/**
 * O passo deixa seguir? Em `review` só o passo de decisão (`reviewDecision`) valida — os de
 * conteúdo nunca travam o revisor por um dado que o autor não preencheu.
 */
export function stepAllows<S>(step: WizardStep<S> | undefined, ctx: WizardStepContext<S>): boolean {
  if (!step?.canContinue) return true;
  if (ctx.mode === 'review' && !step.reviewDecision) return true;
  return step.canContinue(ctx);
}

/** Igualdade rasa por chave (valores comparados por JSON) — "o revisor mexeu neste passo?". */
function sameState(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (a[k] === b[k]) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  }
  return true;
}

export function useWizardState<S extends Record<string, unknown>>(
  opts: UseWizardStateOptions<S>
): UseWizardStateReturn<S> {
  const {
    config,
    mode,
    entities,
    initialState,
    initialResourceId,
    initialRecord,
    assistant,
    resumeAtFirstIncomplete = false,
  } = opts;

  const [state, setState] = useState<S>(initialState);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [furthestIndex, setFurthestIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resourceId, setResourceId] = useState<string | null>(initialResourceId);
  const [resumePending, setResumePending] = useState(resumeAtFirstIncomplete);

  const touchedRef = useRef<Set<keyof S>>(new Set());
  /** Estado ao entrar no passo atual — em `review`, passo sem mudança não regrava. */
  const [entry, setEntry] = useState<{ index: number; state: S }>({ index: 0, state: initialState });
  /** Avanço pendente: a chave do passo de onde saímos. O índice do próximo é resolvido no render
   * seguinte, pela CHAVE — a lista pode crescer no meio do avanço (ex.: o `category` cria a linha
   * e `images`/`dynamic-form` passam a existir) e o "próximo por posição" ficava errado. */
  const [advanceFrom, setAdvanceFrom] = useState<string | null>(null);

  const persisterRef = useRef<ResourcePersister<S> | null>(null);
  if (persisterRef.current === null) {
    persisterRef.current = createResourcePersister<S>({
      resource: config.resource,
      resourceId: initialResourceId,
      onError: (msg) => setError(msg),
      onId: (id) => setResourceId(id),
    });
    if (initialRecord) {
      persisterRef.current.setBaseline(initialRecord);
    }
  }
  const persister = persisterRef.current;

  const patch = useCallback((p: Partial<S>) => {
    for (const k of Object.keys(p) as (keyof S)[]) touchedRef.current.add(k);
    setState((s) => ({ ...s, ...p }));
  }, []);

  const doPersist = useCallback(
    async (
      overrides: Record<string, unknown>
    ): Promise<{ ok: boolean; item: Record<string, unknown> | null }> => {
      setSubmitting(true);
      try {
        setError('');
        const r = await persister.persist(overrides);
        return { ok: r.ok, item: r.item ?? null };
      } catch {
        return { ok: false, item: null };
      } finally {
        setSubmitting(false);
      }
    },
    [persister]
  );

  const doPersistExtras = useCallback(
    async (
      partialExtras: Record<string, unknown>
    ): Promise<{ ok: boolean; item: Record<string, unknown> | null }> => {
      setSubmitting(true);
      try {
        setError('');
        const r = await persister.persistExtras(partialExtras);
        return { ok: r.ok, item: (r as { item?: Record<string, unknown> }).item ?? null };
      } catch {
        return { ok: false, item: null };
      } finally {
        setSubmitting(false);
      }
    },
    [persister]
  );

  const ctx = useMemo<WizardStepContext<S>>(
    () => ({
      state,
      patch,
      entities,
      resourceId,
      mode,
      assist: assistant,
      persist: doPersist,
      persistExtras: doPersistExtras,
      touched: touchedRef.current,
    }),
    [state, patch, entities, resourceId, mode, assistant, doPersist, doPersistExtras]
  );

  const steps = useMemo(() => resolveSteps(config, ctx), [config, ctx]);

  // Retomar: na abertura, pula para o primeiro passo que ainda falta responder. Tudo respondido
  // (só faltou o "Concluir"): abre no último passo.
  const resumeTarget = useMemo(() => {
    if (!resumePending || steps.length === 0) return -1;
    const found = steps.findIndex((s) => !stepAllows(s, ctx));
    return found < 0 ? steps.length - 1 : found;
  }, [resumePending, steps, ctx]);
  if (resumePending && steps.length > 0) {
    setResumePending(false);
    const firstIncomplete = resumeTarget;
    if (firstIncomplete > 0 && firstIncomplete !== currentIndex) {
      setCurrentIndex(firstIncomplete);
      if (firstIncomplete > furthestIndex) setFurthestIndex(firstIncomplete);
    }
  }

  // Avanço pendente → o passo seguinte ao de onde saímos, achado pela chave na lista ATUAL.
  if (advanceFrom !== null) {
    const from = steps.findIndex((s) => s.key === advanceFrom);
    const base = from >= 0 ? from : currentIndex;
    const target = Math.min(base + 1, Math.max(0, steps.length - 1));
    setAdvanceFrom(null);
    if (target !== currentIndex) setCurrentIndex(target);
  }

  // clamp if the enabled() list shrank mid-flow
  const clampedIndex = steps.length > 0 ? Math.min(currentIndex, steps.length - 1) : 0;
  if (clampedIndex !== currentIndex) {
    setCurrentIndex(clampedIndex);
  }
  if (entry.index !== clampedIndex) {
    setEntry({ index: clampedIndex, state });
  }

  // "highest index reached" — bump during render (sanctioned pattern)
  const furthestTarget = mode === 'create' ? clampedIndex : Math.max(0, steps.length - 1);
  if (furthestTarget > furthestIndex) {
    setFurthestIndex(furthestTarget);
  }

  const currentStep: WizardStep<S> | undefined = steps[clampedIndex];
  const isLastStep = clampedIndex >= steps.length - 1;
  const canContinue = stepAllows(currentStep, ctx);

  const runStepPersist = useCallback(
    async (step: WizardStep<S> | undefined): Promise<boolean> => {
      if (!step?.persist) return true;
      // Revisão: o revisor só confere — passo que ele não mexeu não regrava (e não trava num
      // dado incompleto do autor, ex. um formulário que o prestador deixou pela metade).
      if (
        ctx.mode === 'review' &&
        !step.reviewDecision &&
        sameState(entry.state, ctx.state)
      ) {
        return true;
      }
      setSubmitting(true);
      try {
        setError('');
        await step.persist(ctx);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [ctx, entry.state]
  );

  const goBack = useCallback(() => {
    if (submitting) return;
    setCurrentIndex((i) => Math.max(0, i - 1));
  }, [submitting]);

  const goContinue = useCallback(async () => {
    if (!currentStep) return;
    if (!stepAllows(currentStep, ctx)) return;
    const ok = await runStepPersist(currentStep);
    if (!ok) return;
    setAdvanceFrom(currentStep.key);
  }, [currentStep, ctx, runStepPersist]);

  const jumpTo = useCallback(
    async (target: number, opts?: { force?: boolean }) => {
      if (target === clampedIndex) return;
      if (target < 0 || target >= steps.length) return;
      if (target > furthestIndex && !opts?.force) return;
      if (target > clampedIndex) {
        // Avançar pelo trilho obedece a mesma regra do Continuar; `force` (atalho de dev) pula sem validar.
        if (!opts?.force && !stepAllows(currentStep, ctx)) return;
        const ok = await runStepPersist(currentStep);
        if (!ok) return;
      }
      setCurrentIndex(target);
    },
    [clampedIndex, furthestIndex, steps.length, currentStep, ctx, runStepPersist]
  );

  const goTo = useCallback(
    (target: number) => {
      if (submitting) return;
      const bounded = Math.max(0, Math.min(target, furthestIndex, steps.length - 1));
      setCurrentIndex(bounded);
    },
    [submitting, furthestIndex, steps.length]
  );

  const finish = useCallback(async (): Promise<{ ok: boolean; href: string | null }> => {
    if (!stepAllows(currentStep, ctx)) return { ok: false, href: null };
    const ok = await runStepPersist(currentStep);
    if (!ok) return { ok, href: null };
    return { ok, href: config.finishHrefByMode?.[mode] ?? null };
  }, [runStepPersist, currentStep, ctx, config, mode]);

  return {
    ctx,
    steps,
    currentIndex: clampedIndex,
    furthestIndex,
    state,
    patch,
    resourceId,
    canContinue,
    isLastStep,
    submitting,
    error,
    goBack,
    goContinue,
    jumpTo,
    goTo,
    finish,
  };
}
