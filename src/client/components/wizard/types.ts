import type { ComponentType } from 'react';
import type { WizardConversationAdapter } from './conversation-types';

export * from './conversation-types';

export type WizardMode = 'create' | 'edit' | 'review';

export interface WizardEntities {
  [k: string]: unknown;
}

/**
 * Frozen contract — also implemented by the ai_assistant plugin (sibling subproject).
 * Do not change the shape.
 */
export interface WizardAssistant {
  suggest(input: { userText: string; state: Record<string, unknown>; stepKey: string }): Promise<{
    message: string;
    needsMore: boolean;
    patch: Record<string, unknown>;
  }>;
  status: 'ready' | 'degraded' | 'unavailable';
  retry?: () => void;
}

export interface WizardStepContext<S = Record<string, unknown>> {
  state: S;
  patch: (p: Partial<S>) => void;
  entities: WizardEntities;
  resourceId: string | number | null;
  mode: WizardMode;
  assist?: WizardAssistant;
  /** Persisting is a resource-payload operation — keys are resource column names, not state keys. */
  persist: (
    overrides: Record<string, unknown>
  ) => Promise<{ ok: boolean; item: Record<string, unknown> | null }>;
  /** Merge a partial object into the resource row's `extras` jsonb and save (read-merge-write). */
  persistExtras: (partialExtras: Record<string, unknown>) => Promise<{ ok: boolean }>;
  touched: ReadonlySet<keyof S>;
  /** O passo pede pra esconder a Naví agora (ex.: quer forçar seleção manual de um sub-campo
   *  antes de liberar o avanço). A engine some com o dock/fab enquanto isto for `true`. */
  setNaviSuppressed?: (v: boolean) => void;
  /** O passo pede pra avançar pro próximo (mesmo efeito do botão Continuar — valida
   *  `canContinue` e persiste). Chame num efeito, depois do `patch` ter sido aplicado; não no
   *  mesmo tick do `patch`, senão avança com o estado antigo. */
  advance?: () => void;
  /** Volta pro passo de `key` (só passos já alcançados). No-op se o passo não existe na ordem. */
  goToStep?: (key: string) => void;
}

export interface WizardStepProps<S = Record<string, unknown>> extends WizardStepContext<S> {}

export interface WizardStep<S = Record<string, unknown>> {
  key: string;
  label: string;
  /** Rótulo que depende do estado (ex.: por grupo/categoria escolhidos). Vazio/undefined = `label`
   *  (ou o de `messages.wizard.stepLabels`). */
  labelFor?: (ctx: WizardStepContext<S>) => string | undefined;
  Component: ComponentType<WizardStepProps<S>>;
  required?: boolean;
  enabled?: boolean | ((ctx: WizardStepContext<S>) => boolean);
  canContinue?: (ctx: WizardStepContext<S>) => boolean;
  /**
   * Opcional: o passo está completo (pelo conteúdo, não pela posição)? Sem ele, o rail/seletor dá
   * ✓ a todo passo antes do atual (comportamento de sempre). Com ele, ✓ só quando `true`; passo já
   * passado e `false` ganha um marcador neutro ("incompleto") no lugar do ✓. Não trava o avanço —
   * isso é `canContinue`. Ex.: um passo pulado pelo seletor com um campo obrigatório vazio.
   */
  isComplete?: (ctx: WizardStepContext<S>) => boolean;
  persist?: (ctx: WizardStepContext<S>) => Promise<void>;
  assist?: boolean;
  /** Clicar numa tag de sugestão da Naví neste passo (não a multi-seleção, não "Pode seguir")
   *  já aplica a resposta E avança — sem round-trip extra só pra confirmar. Pensado pra passos
   *  de resposta única e já-decidida (ex.: escolher um dos títulos sugeridos). */
  conversationQuickConfirm?: boolean;
  /**
   * Passo onde o revisor decide (`mode === 'review'`). Em `review`, SÓ passos com esta marca
   * validam (`canContinue`); os demais nunca travam o avanço — o revisor confere o que o autor
   * mandou, e um dado faltando (ex.: anúncio sem foto) é motivo para recusar, não para prender o
   * revisor no passo. O wizard mostra um atalho "Decidir" que pula direto para este passo, e em
   * `review` os outros passos só regravam quando o revisor mudou algo neles.
   */
  reviewDecision?: boolean;
}

/**
 * Tela de fim do wizard (no lugar de navegar direto para `finishHref`): diz o que acontece agora
 * (ex.: "Enviado para análise — avisamos quando for publicado") e para onde ir. Dado puro.
 */
export interface WizardCompletion {
  title: string;
  description?: string;
  primary: { label: string; href: string };
  secondary?: { label: string; href: string };
}

/** Textos do "Sair" quando já existe um rascunho salvo (ver `WizardProps.onDiscard`). */
export interface WizardExitDraftMessages {
  title?: string;
  description?: string;
  keep?: string;
  discard?: string;
  stay?: string;
  discarding?: string;
  discardError?: string;
}

export type WizardStepInput<S = Record<string, unknown>> =
  | string
  | WizardStep<S>
  | (WizardStep<S> & { after?: string; before?: string });

export interface WizardConfig<S = Record<string, unknown>> {
  resource: string;
  mode?: WizardMode;
  steps: WizardStepInput<S>[];
  registry?: Record<string, WizardStep<S>>;
  disable?: string[];
  assistant?: WizardAssistant | (() => WizardAssistant);
  conversation?: WizardConversationAdapter | (() => WizardConversationAdapter);
  finishHrefByMode?: Partial<Record<WizardMode, string>>;
}
