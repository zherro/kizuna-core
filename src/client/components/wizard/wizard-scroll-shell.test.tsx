// @vitest-environment jsdom
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

// O <Wizard> lê os textos do provider de preferências (exitConfirm, rótulos dos passos).
vi.mock('../../providers/app-preferences-provider', () => ({
  useAppPreferences: () => ({ messages: { wizard: { exitConfirm: 'Sair?' } } }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const submitResourceMock = vi.fn(async () => ({
  ok: true as const,
  data: { item: { id: '1' } },
}));
vi.mock('../../../lib/resource-submit', () => ({
  submitResource: (...args: unknown[]) => submitResourceMock(...args),
}));

import { defineWizard } from './define-wizard';
import { Wizard } from './wizard';
import { layoutStorageKey } from './wizard-layout';
import { isTypingInField } from './wizard-scroll-shell';

beforeEach(() => {
  window.localStorage.clear();
  // jsdom has no layout engine
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  submitResourceMock.mockClear();
});

type S = { a?: boolean; b?: boolean };

const cfg = defineWizard<S>({
  resource: 'things',
  steps: ['a', 'b', 'c'],
  registry: {
    a: {
      key: 'a',
      label: 'Passo A',
      canContinue: (c) => c.state.a === true,
      persist: async (c) => {
        await c.persist({ a: true });
      },
      Component: (p) => (
        <button type="button" onClick={() => p.patch({ a: true })}>
          responder A
        </button>
      ),
    },
    b: {
      key: 'b',
      label: 'Passo B',
      canContinue: (c) => c.state.b === true,
      Component: (p) => (
        <button type="button" onClick={() => p.patch({ b: true })}>
          responder B
        </button>
      ),
    },
    c: {
      key: 'c',
      label: 'Passo C',
      Component: () => <p>conteudo C</p>,
    },
  },
  finishHrefByMode: { create: '/done' },
});

type T = { valor?: string };
const typed = defineWizard<T>({
  resource: 'things',
  steps: ['v', 'd'],
  registry: {
    v: {
      key: 'v',
      label: 'Valor',
      canContinue: (c) => Number(c.state.valor ?? 0) > 0,
      persist: async (c) => {
        await c.persist({ valor: c.state.valor });
      },
      Component: (p) => (
        <input
          aria-label="valor"
          value={p.state.valor ?? ''}
          onChange={(e) => p.patch({ valor: e.target.value })}
        />
      ),
    },
    d: { key: 'd', label: 'Passo D', Component: () => <p>conteudo D</p> },
  },
  finishHrefByMode: { create: '/done' },
});

function renderScroll() {
  return render(
    <Wizard<S> config={cfg} mode="create" entities={{}} initialResourceId={null} variant="scroll" />
  );
}

describe('<Wizard variant="scroll">', () => {
  it('reveals only the first step, then the next once it validates', async () => {
    renderScroll();

    expect(screen.getByRole('button', { name: /responder A/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /responder B/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /responder A/i }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /responder B/i })).not.toBeNull();
    });
    // step A's persist ran on advance
    expect(submitResourceMock).toHaveBeenCalled();
  });

  it('does not auto-advance while the person is typing in a field', async () => {
    render(
      <Wizard<T>
        config={typed}
        mode="create"
        entities={{}}
        initialResourceId={null}
        variant="scroll"
      />
    );
    const input = screen.getByLabelText('valor') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '15' } });
    // Bem mais que os 600 ms do avanço automático.
    await act(() => new Promise((r) => setTimeout(r, 1200)));
    // "15" já vale, mas a pessoa ainda está no campo: o passo seguinte não aparece sozinho.
    expect(screen.queryByText('conteudo D')).toBeNull();
    // Ela toca em Continuar quando terminar.
    fireEvent.click(screen.getByRole('button', { name: /continuar/i }));
    await waitFor(() => expect(screen.queryByText('conteudo D')).not.toBeNull());
  });

  it('isTypingInField: campo de texto sim; botão e checkbox não', () => {
    const text = document.createElement('input');
    const check = document.createElement('input');
    check.type = 'checkbox';
    expect(isTypingInField(text)).toBe(true);
    expect(isTypingInField(document.createElement('textarea'))).toBe(true);
    expect(isTypingInField(check)).toBe(false);
    expect(isTypingInField(document.createElement('button'))).toBe(false);
    expect(isTypingInField(null)).toBe(false);
  });

  it('shows Continuar before the last step and Concluir only at the last one', async () => {
    renderScroll();
    expect(screen.queryByRole('button', { name: /concluir/i })).toBeNull();
    const continuar = screen.getByRole('button', { name: /continuar/i });
    expect((continuar as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /responder A/i }));
    await screen.findByRole('button', { name: /responder B/i });
    fireEvent.click(screen.getByRole('button', { name: /responder B/i }));

    await waitFor(() => {
      expect(screen.queryByText('conteudo C')).not.toBeNull();
    });
    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: /concluir/i }) as HTMLButtonElement).disabled
      ).toBe(false);
    });
    expect(screen.queryByRole('button', { name: /continuar/i })).toBeNull();
  });

  it('renders the layout toggle and remembers the choice', async () => {
    renderScroll();
    const stepperOpt = screen.getByRole('radio', { name: /passo a passo/i });
    fireEvent.click(stepperOpt);
    await waitFor(() => {
      expect(window.localStorage.getItem(layoutStorageKey('things'))).toBe('stepper');
    });
    // switched to the stepper chrome
    expect(screen.getByRole('button', { name: /cancelar/i })).toBeTruthy();
  });

  it('keeps the assist button reachable after advancing past the assist step', async () => {
    const assistant = {
      status: 'ready' as const,
      suggest: vi.fn(async () => ({ message: '', needsMore: false, patch: {} })),
    };
    const assistCfg = defineWizard<S>({
      resource: 'things',
      steps: ['a', 'b'],
      registry: {
        a: { ...(cfg.registry!.a as object), assist: true } as never,
        b: cfg.registry!.b as never,
      },
      finishHrefByMode: { create: '/done' },
    });
    render(
      <Wizard<S>
        config={assistCfg}
        mode="create"
        entities={{}}
        initialResourceId={null}
        variant="scroll"
        assistant={assistant}
      />
    );
    expect(screen.getByRole('button', { name: /preencher com ia/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /responder A/i }));
    await screen.findByRole('button', { name: /responder B/i });
    // still there even though the current step is now 'b' (no assist flag)
    expect(screen.getByRole('button', { name: /preencher com ia/i })).toBeTruthy();
  });

  it('does not offer the scroll layout in edit mode', () => {
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="1"
        initialRecord={{ id: '1' }}
        variant="scroll"
      />
    );
    expect(screen.queryByRole('radio', { name: /questionário/i })).toBeNull();
    // stepper chrome
    expect(screen.getByRole('button', { name: /cancelar/i })).toBeTruthy();
  });
});
