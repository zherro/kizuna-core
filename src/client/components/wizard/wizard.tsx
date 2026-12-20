'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Gavel } from 'lucide-react';
import { useWizardState } from './use-wizard-state';
import { WizardShell } from './wizard-shell';
import { WizardScrollShell } from './wizard-scroll-shell';
import type { WizardRailStep } from './wizard-rail';
import { WizardLayoutToggle } from './wizard-layout-toggle';
import { WizardHeaderPortal } from './wizard-header-portal';
import { useWizardConversation } from './use-wizard-conversation';
import { useWizardHistory } from './use-wizard-history';
import { WizardDone } from './wizard-done';
import { WizardExitDialog } from './wizard-exit-dialog';
import { NaviLayer } from './navi-layer';
import { NaviPanel } from './navi-panel';
import { type WizardLayout, readStoredLayout, writeStoredLayout } from './wizard-layout';
import { applyAssistPatch } from './apply-assist-patch';
import { Button } from '../ui/button';
import { useCollapsePanelSidebar } from '../panel-sidebar-context';
import { useImmersiveMode } from '../../hooks/use-immersive-mode';
import { useMediaQuery } from '../../hooks/use-media-query';
import { useAppPreferences } from '../../providers/app-preferences-provider';
import type {
  WizardAssistant,
  WizardCompletion,
  WizardConfig,
  WizardConversationAdapter,
  WizardEntities,
  WizardExitDraftMessages,
  WizardMode,
  WizardStepContext,
} from './types';

const DEFAULT_MODE_LABELS: Record<WizardMode, string> = {
  create: 'Novo',
  edit: 'Editar',
  review: 'Revisão',
};

function WizardAssistControl<S extends Record<string, unknown>>({
  assistant,
  stepKey,
  state,
  touched,
  patch,
}: {
  assistant: WizardAssistant;
  stepKey: string;
  state: S;
  touched: ReadonlySet<keyof S>;
  patch: (p: Partial<S>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (assistant.status === 'unavailable') return null;

  if (assistant.status === 'degraded') {
    return (
      <Button variant="ghost" size="sm" onClick={() => assistant.retry?.()}>
        Tentar de novo
      </Button>
    );
  }

  const run = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await assistant.suggest({
        userText: '',
        state: state as Record<string, unknown>,
        stepKey,
      });
      const filtered = applyAssistPatch(res.patch as Partial<S>, state, touched as Set<keyof S>);
      patch(filtered);
      setMessage(res.needsMore ? `${res.message} (mais informações ajudam)` : res.message);
    } catch {
      setMessage('Não foi possível gerar uma sugestão.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="flex items-center gap-2">
      {message ? (
        <span className="text-xs text-muted-foreground" role="status">
          {message}
        </span>
      ) : null}
      <Button variant="ghost" size="sm" onClick={() => void run()} disabled={busy}>
        {busy ? 'Preenchendo...' : 'Preencher com IA'}
      </Button>
    </span>
  );
}

export interface WizardProps<S extends Record<string, unknown> = Record<string, unknown>> {
  config: WizardConfig<S>;
  mode: WizardMode;
  entities: WizardEntities;
  initialResourceId: string | null;
  initialState?: S;
  /** Full resource record (edit/review) to hydrate the persister baseline before the first partial persist. */
  initialRecord?: Record<string, unknown>;
  modeLabels?: Partial<Record<WizardMode, string>>;
  assistant?: WizardAssistant | (() => WizardAssistant);
  /**
   * Conversational Naví (additive contract, `WizardConversation`). When present and not
   * `unavailable`, the wizard renders the assisted layer (dock + panel) and the one-shot
   * `assistant` button is suppressed. `create`-only by convention (the app decides).
   */
  conversation?: WizardConversationAdapter | (() => WizardConversationAdapter);
  onExit?: () => void;
  /**
   * Initial step layout. The header toggle can switch it live and the choice is remembered per
   * resource in localStorage. The `scroll` (immersive questionnaire) layout applies to `create`
   * only — `edit`/`review` always use the `stepper`. Defaults to `'stepper'`.
   */
  variant?: WizardLayout;
  /**
   * Fixes the layout to `variant` (default `'stepper'`): hides the header toggle and ignores the
   * layout remembered in localStorage. `scroll` still only applies to `create`.
   */
  lockLayout?: boolean;
  /**
   * Rota de edição do recurso recém-criado. Em `create`, assim que a linha nasce (1º persist com
   * id) a URL é trocada por `editHref(id)` (sem recarregar nem remontar) e o wizard passa a
   * `edit` — recarregar a página ou voltar depois abre o mesmo registro em edição.
   */
  editHref?: (id: string) => string;
  /**
   * Cabeçalho do wizard. `'compact'` (padrão) não desenha a tarja do topo: o Cancelar vai para o
   * rodapé de navegação, ao lado do Voltar, e o passo ganha a altura da tela. `'bar'` mantém a
   * barra antiga (rótulo do modo + Cancelar) projetada no cabeçalho do painel.
   */
  header?: 'compact' | 'bar';
  /**
   * Roda depois do último passo gravar, antes da tela de fim/navegação (ex.: tirar o registro de
   * rascunho e mandar para análise). `false` (ou erro) segura o wizard no último passo.
   */
  onComplete?: (ctx: WizardStepContext<S>) => Promise<boolean | void>;
  /** Tela de fim em vez de navegar direto para `finishHref` (ver `WizardCompletion`). */
  completion?: WizardCompletion | null;
  /**
   * Com a linha já criada, o "Cancelar" oferece "continuar depois" (fica o rascunho) ou "sair e
   * descartar" — que chama isto com o id (deve apagar de verdade). `true` = descartou. Sem isto,
   * sair de uma linha criada só sai.
   */
  onDiscard?: (resourceId: string) => Promise<boolean>;
  /** Abre no primeiro passo que ainda falta responder (retomar rascunho). */
  resumeAtFirstIncomplete?: boolean;
}

export function Wizard<S extends Record<string, unknown> = Record<string, unknown>>({
  config,
  mode: modeProp,
  entities,
  initialResourceId,
  initialState,
  initialRecord,
  modeLabels,
  header = 'compact',
  assistant,
  conversation,
  onExit,
  variant,
  lockLayout = false,
  editHref,
  onComplete,
  completion,
  onDiscard,
  resumeAtFirstIncomplete = false,
}: WizardProps<S>) {
  const router = useRouter();
  const { messages } = useAppPreferences();

  // Desktop: encolhe o menu lateral do painel enquanto o wizard está aberto; ao sair reabre (a
  // menos que o usuário tenha mexido no menu nesse meio tempo — aí vale a escolha dele).
  useCollapsePanelSidebar();
  // Mobile: some o header do site/painel e a barra inferior — o formulário usa a tela toda, com o
  // próprio cabeçalho (seletor de passos) e o próprio rodapé de ações.
  useImmersiveMode();
  const mobile = useMediaQuery('(max-width: 767px)');

  // Layout is only switchable in `create`; edit/review always use the stepper (the scroll layout
  // has no persist-without-advance story). Seed from `variant` for a stable first paint, then
  // correct from localStorage on mount to avoid a hydration mismatch.
  // O layout segue o modo de ENTRADA (não muda no meio do preenchimento); o resto do wizard usa
  // `mode`, que vira `edit` quando a linha é criada (ver o efeito depois de `useWizardState`).
  const [mode, setMode] = useState<WizardMode>(modeProp);
  const layoutSwitchable = modeProp === 'create' && !lockLayout;
  const [layout, setLayout] = useState<WizardLayout>(variant ?? 'stepper');
  useEffect(() => {
    if (!layoutSwitchable) return;
    const stored = readStoredLayout(config.resource);
    if (stored) setLayout(stored);
  }, [layoutSwitchable, config.resource]);
  const changeLayout = (next: WizardLayout) => {
    setLayout(next);
    writeStoredLayout(config.resource, next);
  };
  const effectiveLayout: WizardLayout =
    layoutSwitchable || (lockLayout && modeProp === 'create') ? layout : 'stepper';
  const layoutToggle = layoutSwitchable ? (
    <WizardLayoutToggle value={layout} onChange={changeLayout} />
  ) : undefined;

  // assistant / conversation may be hook-like factories — must be called unconditionally.
  const resolvedAssistant =
    typeof assistant === 'function' ? (assistant as () => WizardAssistant)() : assistant;
  const resolvedConversation =
    typeof conversation === 'function'
      ? (conversation as () => WizardConversationAdapter)()
      : conversation;

  const wz = useWizardState<S>({
    config,
    mode,
    entities,
    initialState: initialState ?? ({} as S),
    initialResourceId,
    initialRecord,
    assistant: resolvedAssistant,
    resumeAtFirstIncomplete,
  });

  const {
    steps: rawSteps,
    currentIndex,
    furthestIndex,
    canContinue,
    isLastStep,
    submitting,
    error,
    goBack,
    goContinue,
    jumpTo,
    goTo,
    finish,
    ctx,
  } = wz;

  // Cada passo é uma entrada do histórico: o "voltar" do celular volta um passo, não sai do wizard.
  // Depois de um "voltar" do navegador, o questionário não pode revelar o próximo passo sozinho
  // (o passo reaberto já está válido e o auto-avanço desfazia o voltar): segura até a pessoa
  // mexer em algo (o estado muda) ou tocar em "Continuar".
  const [popHeldState, setPopHeldState] = useState<S | null>(null);
  const history = useWizardHistory({
    key: `wz:${config.resource}`,
    index: currentIndex,
    onPop: (i) => {
      setPopHeldState(ctx.state);
      goTo(i);
    },
    // Só quem edita o próprio cadastro troca a URL pela de edição. Na revisão (admin), a URL fica a
    // da revisão: com a de edição do dono, recarregar abria o anúncio como edição (regressão
    // 2026-11-29, `/painel/meus-servicos/232` durante a revisão do #232).
    url: mode !== 'review' && wz.resourceId && editHref ? editHref(wz.resourceId) : null,
  });
  const back = () => history.back(goBack);
  const [done, setDone] = useState(false);

  // Rótulos do stepper: `labelFor(ctx)` do passo (ex.: por grupo) → `messages.wizard.stepLabels`
  // (i18n) → o do registry.
  const stepLabels = (messages.wizard as { stepLabels?: Record<string, string> }).stepLabels;
  const steps = useMemo(
    () =>
      rawSteps.map((s) => {
        const label = s.labelFor?.(ctx)?.trim() || stepLabels?.[s.key];
        return label ? { ...s, label } : s;
      }),
    [rawSteps, stepLabels, ctx]
  );

  // Linha criada (id definido) ainda em `create` → troca a URL pela de edição e vira `edit`.
  useEffect(() => {
    if (mode !== 'create' || !wz.resourceId || !editHref) return;
    setMode('edit');
    window.history.replaceState(window.history.state, '', editHref(wz.resourceId));
  }, [mode, wz.resourceId, editHref]);

  const conv = useWizardConversation<S>({
    adapter: resolvedConversation,
    steps,
    currentIndex,
    ctx,
    goContinue,
    submitting,
    canContinue,
    isLastStep,
  });

  // Um passo pode pedir pra esconder a Naví por um tempo (ex.: categoria força seleção manual
  // das tags de especialidade antes de liberar o avanço). Reseta ao trocar de passo — sem isto,
  // um passo que suprimiu e nunca limpou (ex. saiu por "Voltar") deixaria a Naví escondida pro
  // resto do wizard.
  const [naviSuppressed, setNaviSuppressed] = useState(false);
  useEffect(() => {
    setNaviSuppressed(false);
  }, [currentIndex]);

  const stepCtx = useMemo(
    () => ({
      ...ctx,
      setNaviSuppressed,
      advance: () => void goContinue(),
      goToStep: (key: string) => {
        const index = steps.findIndex((s) => s.key === key);
        if (index >= 0) void jumpTo(index);
      },
    }),
    [ctx, goContinue, jumpTo, steps]
  );

  const totalSteps = steps.length;
  const currentStep = currentIndex + 1;
  // Em desenvolvimento dá pra pular para qualquer passo (rail e seletor), sem responder os anteriores.
  const devJump = process.env.NODE_ENV !== 'production';
  const progress = totalSteps > 1 ? Math.round((currentIndex / (totalSteps - 1)) * 100) : 100;
  // ✓ do rail/seletor: pelo `isComplete` do passo quando existe; sem ele, pela posição.
  const railSteps: WizardRailStep[] = steps.map((s) =>
    s.isComplete ? { label: s.label, complete: s.isComplete(ctx) } : { label: s.label }
  );
  // Pelo modo de ENTRADA: um cadastro novo vira `edit` quando a linha nasce (no meio do
  // preenchimento) e o botão trocava de "Continuar" para "Salvar e continuar" — parecia outra tela.
  const continueLabel = modeProp === 'edit' ? 'Salvar e continuar' : 'Continuar';

  // Revisão: atalho "Decidir" em qualquer passo — o revisor não precisa passar por todos para
  // aprovar ou recusar (ex.: anúncio sem foto, que antes prendia no passo Fotos).
  const decisionIndex = mode === 'review' ? steps.findIndex((s) => s.reviewDecision) : -1;
  const decideLabel =
    (messages.wizard as { moderation?: { decide?: string } }).moderation?.decide ?? 'Decidir';
  const decideControl =
    decisionIndex >= 0 && decisionIndex !== currentIndex ? (
      <Button
        size="sm"
        onClick={() => void jumpTo(decisionIndex)}
        disabled={submitting}
        data-wz-decide
      >
        <Gavel className="mr-1 h-4 w-4" /> {decideLabel}
      </Button>
    ) : undefined;
  const modeLabel = modeLabels?.[mode] ?? DEFAULT_MODE_LABELS[mode];

  const leave = onExit ?? (() => router.push(config.finishHrefByMode?.[mode] ?? '/painel'));
  const exitDraftMessages = (messages.wizard as { exitDraft?: WizardExitDraftMessages }).exitDraft;
  const [exitOpen, setExitOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  // Sair: com a linha criada e `onDiscard`, escolhe entre continuar depois e descartar de
  // verdade. Cadastro novo sem linha: só o que foi digitado se perde — confirma. Resto: sai.
  const exit = () => {
    if (wz.resourceId && onDiscard) {
      setDiscardError(null);
      setExitOpen(true);
      return;
    }
    if (mode === 'create') {
      const ok = typeof window === 'undefined' || window.confirm(messages.wizard.exitConfirm);
      if (!ok) return;
    }
    leave();
  };
  const discard = () => {
    const id = wz.resourceId;
    if (!id || !onDiscard) return;
    setDiscarding(true);
    setDiscardError(null);
    void onDiscard(id)
      .then((ok) => {
        if (ok) {
          setExitOpen(false);
          leave();
          return;
        }
        setDiscardError(
          exitDraftMessages?.discardError ?? 'Não deu para descartar agora. Tente de novo.'
        );
      })
      .catch(() =>
        setDiscardError(
          exitDraftMessages?.discardError ?? 'Não deu para descartar agora. Tente de novo.'
        )
      )
      .finally(() => setDiscarding(false));
  };

  // Sem destino para o modo (ex.: `edit`, ou `create` que virou `edit` ao criar a linha), sai
  // pelo mesmo caminho do Cancelar — senão o Concluir salva e fica parado.
  const handleFinish = () => {
    void finish().then(async ({ ok, href }) => {
      if (!ok) return;
      if (onComplete) {
        const completed = await onComplete(ctx).catch(() => false);
        if (completed === false) return;
      }
      if (completion) {
        setDone(true);
        return;
      }
      if (href) router.push(href);
      else leave();
    });
  };

  const Step = steps[currentIndex]?.Component;
  const activeStep = steps[currentIndex];

  // The one-shot assist button only shows when there is NO conversational Naví active.
  const showAssist =
    !conv.active &&
    Boolean(resolvedAssistant) &&
    (effectiveLayout === 'scroll' ? steps.some((s) => s.assist) : Boolean(activeStep?.assist));
  const assistControl =
    showAssist && resolvedAssistant ? (
      <WizardAssistControl
        assistant={resolvedAssistant}
        stepKey={activeStep?.key ?? steps[0]?.key ?? ''}
        state={ctx.state}
        touched={ctx.touched}
        patch={ctx.patch}
      />
    ) : undefined;

  // `bar`: mode label + layout toggle + assist affordance + Cancelar, projected into the app's
  // one header via portal. `compact`: no top bar — Cancelar lives in the footer; the toggle/assist
  // affordances (when any) still go to the header slot, without label nor Cancelar.
  const compact = header === 'compact';
  const chrome = mobile ? null : compact ? (
    layoutToggle || assistControl || decideControl ? (
      <WizardHeaderPortal compact>
        {layoutToggle}
        {assistControl}
        {decideControl}
      </WizardHeaderPortal>
    ) : null
  ) : (
    <WizardHeaderPortal>
      <span className="hidden truncate text-sm font-semibold text-foreground sm:inline">
        {modeLabel}
      </span>
      {layoutToggle}
      {assistControl}
      {decideControl}
      <Button variant="ghost" size="sm" onClick={exit}>
        Cancelar
      </Button>
    </WizardHeaderPortal>
  );
  const onCancel = compact ? exit : undefined;
  // Mobile: a chrome vai no cabeçalho do formulário (o do painel some no modo imersivo) — num
  // lugar só, nunca nos dois. No `bar` o Cancelar não está no rodapé, então vem junto.
  const topBarExtra =
    mobile && (layoutToggle || assistControl || decideControl || !compact) ? (
      <>
        {layoutToggle}
        {assistControl}
        {decideControl}
        {compact ? null : (
          <Button variant="ghost" size="sm" onClick={exit}>
            Cancelar
          </Button>
        )}
      </>
    ) : undefined;

  const naviShown = (conv.active || conv.endedMidway) && !naviSuppressed;
  const naviSlot = naviShown ? <NaviLayer conv={conv} /> : undefined;

  const shell =
    effectiveLayout === 'scroll' ? (
      <WizardScrollShell
        steps={steps}
        railSteps={railSteps}
        currentIndex={currentIndex}
        state={ctx.state}
        canContinue={canContinue}
        submitting={submitting}
        error={error}
        isLastStep={isLastStep}
        onAdvance={() => void goContinue()}
        onFinish={handleFinish}
        continueLabel={continueLabel}
        autoReveal={(!naviShown || conv.minimized) && popHeldState !== ctx.state}
        ground={conv.active ? 'navi' : 'default'}
        naviSlot={naviSlot}
        renderStep={(step) => <step.Component {...stepCtx} />}
        onCancel={onCancel}
        topBarExtra={topBarExtra}
      />
    ) : (
      <WizardShell
        currentStep={currentStep}
        currentIndex={currentIndex}
        progress={progress}
        railSteps={railSteps}
        furthest={devJump ? totalSteps : Math.min(furthestIndex + 1, totalSteps)}
        onJump={(step) => void jumpTo(step - 1, { force: devJump })}
        topBarExtra={topBarExtra}
        isLastStep={isLastStep}
        showContinue
        continueLabel={continueLabel}
        canContinue={canContinue}
        finishBlocked={!canContinue}
        submitting={submitting}
        error={error}
        onBack={back}
        onCancel={onCancel}
        onContinue={() => void goContinue()}
        onFinish={handleFinish}
        ground={conv.active ? 'navi' : 'default'}
        naviSlot={naviSlot}
      >
        {Step ? <Step {...stepCtx} /> : null}
      </WizardShell>
    );

  if (done && completion) {
    return <WizardDone {...completion} />;
  }

  return (
    <>
      {chrome}
      {shell}
      {naviShown ? <NaviPanel conv={conv} /> : null}
      <WizardExitDialog
        open={exitOpen}
        busy={discarding}
        error={discardError}
        messages={exitDraftMessages}
        onKeep={() => {
          setExitOpen(false);
          leave();
        }}
        onDiscard={discard}
        onStay={() => setExitOpen(false)}
      />
    </>
  );
}

export default Wizard;
