// @vitest-environment jsdom
import { describe, expect, it, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { AppPreferencesProvider } from '../../../providers/app-preferences-provider';
import { SERVICE_WIZARD_STEPS } from './index';
import { buildModerationFields } from './step-moderation';
import type { WizardStepProps } from '../../wizard/types';
import type { ServiceWizardState } from '../service-type';

afterEach(cleanup);

// AppPreferencesProvider lê `prefers-color-scheme` — jsdom não implementa matchMedia.
if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
}

describe('SERVICE_WIZARD_STEPS', () => {
  it('tem as 9 chaves', () => {
    expect(Object.keys(SERVICE_WIZARD_STEPS).sort()).toEqual([
      'category',
      'description',
      'dynamic-form',
      'images',
      'links',
      'location',
      'moderation',
      'price',
      'start',
    ]);
  });

  it('start.canContinue exige título com 5+ chars', () => {
    const cc = SERVICE_WIZARD_STEPS.start.canContinue!;
    expect(cc({ state: { title: 'abc' } } as never)).toBe(false);
    expect(cc({ state: { title: 'Barbeiro' } } as never)).toBe(true);
  });

  it('images.enabled exige resourceId', () => {
    const en = SERVICE_WIZARD_STEPS.images.enabled as (c: unknown) => boolean;
    expect(en({ resourceId: null })).toBe(false);
    expect(en({ resourceId: '7' })).toBe(true);
  });

  it('dynamic-form.enabled exige formKey na categoria + resourceId', () => {
    const en = SERVICE_WIZARD_STEPS['dynamic-form'].enabled as (c: unknown) => boolean;
    const ctx = (over: Record<string, unknown>) => ({
      resourceId: '1',
      state: { categoryId: '9' },
      entities: { categories: [{ id: '9', formKey: 'svc_extra' }] },
      ...over,
    });
    expect(en(ctx({}))).toBe(true);
    expect(en(ctx({ resourceId: null }))).toBe(false);
    expect(en(ctx({ entities: { categories: [{ id: '9', formKey: null }] } }))).toBe(false);
  });

  it('moderation.enabled só em review', () => {
    const en = SERVICE_WIZARD_STEPS.moderation.enabled as (c: unknown) => boolean;
    expect(en({ mode: 'review' })).toBe(true);
    expect(en({ mode: 'edit' })).toBe(false);
  });

  it('moderação: "Motivo da recusa" só aparece ao recusar', () => {
    const t = { reasons: {} } as unknown as Parameters<typeof buildModerationFields>[0];
    const names = (decision?: string) => buildModerationFields(t, decision).map((f) => f.name);
    expect(names('rejected')).toEqual(['decision', 'rejectionReason', 'decisionNote']);
    expect(names('approved')).toEqual(['decision', 'decisionNote']);
    expect(names('escalated')).toEqual(['decision', 'decisionNote']);
    expect(names('')).toEqual(['decision', 'decisionNote']);
  });
});

describe('stacked (scroll) layout adaptations', () => {
  const baseCtx = (over: Partial<WizardStepProps<ServiceWizardState>> = {}) =>
    ({
      state: {
        title: '',
        groupId: 'g1',
        categoryId: '',
        subcategoryIds: [],
        description: '',
        serviceLocation: '',
        startingPrice: 0,
        priceUnit: 'quote',
        imageIds: [],
        decision: '',
        rejectionReason: '',
        decisionNote: '',
        dynamicFormValid: true,
        addressComplete: false,
        addresses: [],
      },
      patch: () => {},
      entities: {
        groups: [{ id: 'g1', name: 'Casa', icon: null, sortOrder: 0, description: '' }],
        categories: [{ id: 'c1', name: 'Elétrica', slug: 'eletrica', categoryGroupId: 'g1' }],
        subcategories: [],
      },
      resourceId: null,
      mode: 'create',
      persist: async () => ({ ok: true, item: null }),
      persistExtras: async () => ({ ok: true }),
      touched: new Set(),
      ...over,
    }) as unknown as WizardStepProps<ServiceWizardState>;

  it('StepCategory mostra as categorias do grupo inline (sem modal nem busca)', () => {
    const StepCategory = SERVICE_WIZARD_STEPS.category.Component;
    render(
      <AppPreferencesProvider>
        <StepCategory {...baseCtx()} />
      </AppPreferencesProvider>
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByPlaceholderText(/Buscar/)).toBeNull();
    expect(screen.getByRole('button', { name: /Elétrica/ })).toBeTruthy();
  });
});
