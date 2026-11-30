'use client';

import { useEffect } from 'react';
import { useAppPreferences } from '../../../providers/app-preferences-provider';
import { Button } from '../../ui/button';
import { CurrencyInput, formatBRL } from '../../ui/currency-input';
import type { WizardEntities, WizardStep, WizardStepProps } from '../../wizard/types';
import { PRICE_UNIT_LABEL } from '../service-labels';
import {
  SERVICE_PRICE_UNIT_OPTIONS,
  defaultPriceUnitForCategory,
  type ServiceCategory,
  type ServiceWizardState,
} from '../service-type';
import {
  DEFAULT_PRICE_PROFILE,
  cleanPriceTable,
  resolvePriceTable,
  type PriceProfile,
} from './price-options';
import { PriceTableEditor, type PriceTableLabels } from './price-table-editor';
import { resolveStepProfile, type StepProfiles } from './step-profiles';
import { StepHeader } from './step-header';
import { StepHint } from './step-hint';


type PriceOptionMessages = Record<string, { title?: string; description?: string } | undefined>;

/** Abaixo disto (em reais) o passo pergunta "é isso mesmo?" — quase sempre é erro de digitação. */
export const LOW_PRICE_WARNING = 10;

/** `messages.wizard.price.lowPrice` com `{valor}` → texto; sem a mensagem, o padrão do core. */
export function lowPriceText(template: string | undefined, value: number): string {
  const valor = `R$ ${formatBRL(value)}`;
  return (template ?? 'É isso mesmo? {valor}. Se o certo for mais, apague e digite de novo.').replace(
    '{valor}',
    valor
  );
}

/** Perfil que vale agora: categoria → grupo → custom global → padrão do core. */
export function resolvePriceProfile(
  profiles: StepProfiles<PriceProfile> | undefined,
  entities: WizardEntities,
  state: Pick<ServiceWizardState, 'groupId' | 'categoryId'>
): PriceProfile {
  return resolveStepProfile(DEFAULT_PRICE_PROFILE, profiles, entities, state);
}

/**
 * Passo 4 — forma de cobrança + valor a partir de + (opcional) tabela de preços. O valor é
 * opcional ('sob orçamento' + R$ 0 é válido); a forma de cobrança precisa estar escolhida.
 *
 * O perfil (`stepProfiles.price`) define quais formas de cobrança aparecem, se mostra o "a partir
 * de" e se mostra a tabela. Título/descrição de cada forma vêm de
 * `messages.wizard.price.options[textKey ?? value]`, com fallback nos textos padrão. O que vai
 * pro banco não muda: `price_unit`/`starting_price` nas colunas, a tabela em `extras.priceTable`.
 */
export function createStepPrice(profiles?: StepProfiles<PriceProfile>) {
  return function StepPrice({
    state,
    patch,
    entities,
    touched,
    mode,
  }: WizardStepProps<ServiceWizardState>) {
    const profile = resolvePriceProfile(profiles, entities, state);
    const showAmount = profile.startingPrice !== false;
    const table = resolvePriceTable(profile);
    const startingPrice = state.startingPrice ?? 0;
    const priceUnit = state.priceUnit ?? '';
    // "A combinar": sem valor fixo (o valor gravado fica 0). Começa DESLIGADO e sem valor — a
    // pessoa digita o preço ou toca em "A combinar" de propósito (`priceCanContinue`). Antes ele
    // começava ligado e o passo contava como respondido sem resposta nenhuma (e2e 2026-11-29).
    const toAgree = state.priceToAgree === true;
    const setToAgree = (next: boolean) => patch({ priceToAgree: next });
    const isQuote = priceUnit === 'quote';
    const { messages } = useAppPreferences();
    const t = messages.wizard;
    const optionMessages = (t.price as { options?: PriceOptionMessages }).options ?? {};
    const tableLabels = (t.price as { table?: PriceTableLabels }).table;

    // Default do perfil: `defaultValue`, senão (padrão do core) o default por categoria; sem
    // nenhum dos dois, nada vem selecionado. Só entra se for uma das opções do perfil.
    const category = (entities.categories as ServiceCategory[] | undefined)?.find(
      (c) => String(c.id) === String(state.categoryId)
    );
    const wanted =
      profile.defaultValue ??
      (profile.defaultByCategory ? defaultPriceUnitForCategory(category?.slug) : '');
    const initial = profile.options.some((option) => option.value === wanted) ? wanted : '';

    // 1) Ainda sem forma de cobrança (cadastro novo ou rascunho que não chegou aqui) → aplica o
    //    default (ou deixa vazio). Não depende do modo: o cadastro novo vira `edit` quando a linha
    //    nasce (no passo categoria), antes de chegar aqui.
    // 2) O usuário trocou para um valor fora das opções do perfil (trocou de grupo/categoria) →
    //    volta ao default/vazio. Sem toque não mexe: um serviço antigo pode ter uma forma de
    //    cobrança fora do perfil.
    useEffect(() => {
      if (mode === 'review') return;
      const known = profile.options.some((option) => option.value === priceUnit);
      const next = !priceUnit
        ? initial
        : touched.has('priceUnit') && !known
          ? initial
          : priceUnit;
      if (next !== priceUnit) patch({ priceUnit: next });
    }, [mode, touched, priceUnit, initial, profile.options, patch]);

    return (
      <div className="space-y-6">
        <StepHeader title={t.price.title} subtitle={t.price.subtitle} why={t.price.why} />

        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{t.price.unitLabel}</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {profile.options.map((option) => {
              const active = priceUnit === option.value;
              const curated = SERVICE_PRICE_UNIT_OPTIONS.find((o) => o.value === option.value);
              const custom = optionMessages[option.textKey ?? option.value];
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => patch({ priceUnit: option.value })}
                  data-active={active}
                  className="wz-selectable rounded-xl border bg-background p-3.5 text-left"
                >
                  <div className="text-sm font-semibold text-foreground">
                    {custom?.title ?? curated?.label ?? PRICE_UNIT_LABEL[option.value]}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {custom?.description ?? curated?.hint}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {showAmount ? (
          <div className="space-y-1.5">
            <label htmlFor="starting-price" className="block text-sm font-medium text-foreground">
              {isQuote ? t.price.amountOptional : t.price.amount}
            </label>
            <div className="flex max-w-md gap-2">
              {/* Com "A combinar" ligado o campo NÃO fica desabilitado: tocar nele desliga o "A
                  combinar" e deixa digitar. Desabilitado, a pessoa tocava, digitava e nada
                  acontecia (teste e2e 2026-11-29) — o passo seguia como "a combinar" calado. */}
              <CurrencyInput
                id="starting-price"
                value={toAgree ? 0 : startingPrice}
                onValueChange={(value) => {
                  if (toAgree) setToAgree(false);
                  patch({ startingPrice: value });
                }}
                onFocus={() => {
                  if (toAgree) setToAgree(false);
                }}
                className="h-12 text-base"
              />
              <Button
                type="button"
                variant={toAgree ? 'default' : 'outline'}
                aria-pressed={toAgree}
                className="h-12 shrink-0"
                onClick={() => {
                  const next = !toAgree;
                  patch(next ? { priceToAgree: true, startingPrice: 0 } : { priceToAgree: false });
                }}
              >
                {t.price.agree}
              </Button>
            </div>
            {!toAgree && startingPrice > 0 && startingPrice < LOW_PRICE_WARNING ? (
              <StepHint tone="warning">
                {lowPriceText(
                  (t.price as { lowPrice?: string }).lowPrice,
                  startingPrice
                )}
              </StepHint>
            ) : null}
            {isQuote ? <StepHint tone="info">{t.price.quoteHint}</StepHint> : null}
            {!isQuote && priceUnit && !toAgree && !(startingPrice > 0) ? (
              <StepHint tone="info">
                {(t.price as { needAmount?: string }).needAmount ??
                  'Digite quanto você cobra ou toque em “A combinar”.'}
              </StepHint>
            ) : null}
          </div>
        ) : null}

        {table ? (
          <PriceTableEditor
            rows={state.priceTable ?? []}
            onChange={(rows) => patch({ priceTable: rows })}
            fields={table.fields}
            maxRows={table.maxRows}
            labels={tableLabels}
          />
        ) : null}
      </div>
    );
  };
}

/**
 * O passo `price` deixa seguir? Forma de cobrança escolhida e, quando o perfil mostra o valor e a
 * forma não é "sob orçamento", um valor > 0 OU "A combinar" marcado de propósito.
 */
export function priceCanContinue(
  profile: PriceProfile,
  state: Pick<ServiceWizardState, 'priceUnit' | 'startingPrice' | 'priceToAgree'>
): boolean {
  if (!state.priceUnit) return false;
  if (profile.startingPrice === false || state.priceUnit === 'quote') return true;
  return state.priceToAgree === true || Number(state.startingPrice ?? 0) > 0;
}

/** Passo `price` pronto pro registry, com os perfis dados (padrão: o do core). */
export function createPriceStep(
  profiles?: StepProfiles<PriceProfile>
): WizardStep<ServiceWizardState> {
  return {
    key: 'price',
    label: 'Quanto você cobra',
    Component: createStepPrice(profiles),
    // Forma de cobrança escolhida (num perfil sem default nada vem selecionado) + valor ou "A
    // combinar" explícito (ver `priceCanContinue`).
    canContinue: (ctx) =>
      priceCanContinue(resolvePriceProfile(profiles, ctx.entities, ctx.state), ctx.state),
    persist: async (ctx) => {
      const profile = resolvePriceProfile(profiles, ctx.entities, ctx.state);
      await ctx.persist({
        startingPrice:
          profile.startingPrice === false || ctx.state.priceToAgree === true
            ? 0
            : ctx.state.startingPrice,
        ...(ctx.state.priceUnit ? { priceUnit: ctx.state.priceUnit } : {}),
      });
      // A tabela vive no jsonb `extras` (read-merge-write) — o resto de `extras` é preservado.
      if (resolvePriceTable(profile)) {
        await ctx.persistExtras({ priceTable: cleanPriceTable(ctx.state.priceTable) });
      }
    },
  };
}

/** Componente padrão (mantido pra quem importa `StepPrice` direto). */
export const StepPrice = createStepPrice();
