// @vitest-environment jsdom
import { describe, expect, it, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), prefetch: vi.fn() }),
}));

const submitResourceMock = vi.fn(async () => ({
  ok: true as const,
  data: { item: { id: '7' } },
}));
vi.mock('../../../lib/resource-submit', () => ({
  submitResource: (...args: unknown[]) => submitResourceMock(...args),
}));

vi.mock('../../providers/app-preferences-provider', () => ({
  useAppPreferences: () => ({ messages: { wizard: { exitConfirm: 'Sair?' } } }),
}));

import { defineWizard } from './define-wizard';
import { Wizard } from './wizard';

afterEach(() => {
  cleanup();
  submitResourceMock.mockClear();
  pushMock.mockClear();
  window.history.replaceState(null, '');
});

type S = { a?: boolean; b?: boolean };

const cfg = defineWizard<S>({
  resource: 'coisas',
  steps: ['a', 'b', 'c'],
  registry: {
    a: {
      key: 'a',
      label: 'Passo A',
      canContinue: (c) => c.state.a === true,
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
    c: { key: 'c', label: 'Passo C', Component: () => <p>conteudo C</p> },
  },
  finishHrefByMode: { create: '/lista', edit: '/lista' },
});

describe('<Wizard> rascunho', () => {
  it('Concluir roda onComplete e mostra a tela de fim em vez de navegar', async () => {
    const onComplete = vi.fn(async () => true);
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        initialState={{ a: true, b: true }}
        onComplete={onComplete}
        completion={{
          title: 'Enviado para análise',
          description: 'Avisamos quando for publicado.',
          primary: { label: 'Ver meus serviços', href: '/lista' },
        }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /salvar e continuar/i }));
    fireEvent.click(await screen.findByRole('button', { name: /salvar e continuar/i }));
    fireEvent.click(await screen.findByRole('button', { name: /concluir/i }));
    expect(await screen.findByText('Enviado para análise')).toBeTruthy();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(pushMock).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /ver meus serviços/i }).getAttribute('href')).toBe(
      '/lista'
    );
  });

  it('onComplete false segura no último passo', async () => {
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        initialState={{ a: true, b: true }}
        resumeAtFirstIncomplete
        onComplete={async () => false}
        completion={{ title: 'Fim', primary: { label: 'Ok', href: '/x' } }}
      />
    );
    // tudo respondido: abre no último passo
    fireEvent.click(await screen.findByRole('button', { name: /concluir/i }));
    await waitFor(() => expect(submitResourceMock).not.toHaveBeenCalled());
    expect(screen.queryByText('Fim')).toBeNull();
    expect(screen.getByText('conteudo C')).toBeTruthy();
  });

  it('retomar abre no primeiro passo que falta', () => {
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        initialState={{ a: true }}
        resumeAtFirstIncomplete
      />
    );
    expect(screen.getByRole('button', { name: /responder B/i })).toBeTruthy();
  });

  it('Cancelar com linha criada: continuar depois sai; descartar chama onDiscard e sai', async () => {
    const onExit = vi.fn();
    const onDiscard = vi.fn(async () => true);
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        onExit={onExit}
        onDiscard={onDiscard}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /voltar ao formulário/i }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onExit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
    fireEvent.click(screen.getByRole('button', { name: /continuar depois/i }));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
    fireEvent.click(screen.getByRole('button', { name: /descartar/i }));
    await waitFor(() => expect(onDiscard).toHaveBeenCalledWith('7'));
    await waitFor(() => expect(onExit).toHaveBeenCalledTimes(2));
  });

  it('descarte que falha avisa e não sai', async () => {
    const onExit = vi.fn();
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        onExit={onExit}
        onDiscard={async () => false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /cancelar/i }));
    fireEvent.click(screen.getByRole('button', { name: /descartar/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onExit).not.toHaveBeenCalled();
  });
});

describe('<Wizard> histórico do navegador', () => {
  it('cada passo é uma entrada: o voltar do aparelho volta um passo', async () => {
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        initialState={{ a: true, b: true }}
      />
    );
    const base = window.history.length;
    fireEvent.click(screen.getByRole('button', { name: /salvar e continuar/i }));
    expect(await screen.findByRole('button', { name: /responder B/i })).toBeTruthy();
    expect(window.history.length).toBe(base + 1);
    expect((window.history.state as Record<string, unknown>)['wz:coisas']).toBe(1);

    // simula o "voltar" do aparelho: o navegador volta à entrada do passo 0
    act(() => {
      window.history.replaceState({ 'wz:coisas': 0, 'wz:coisas:d': 0 }, '');
      window.dispatchEvent(
        new PopStateEvent('popstate', { state: { 'wz:coisas': 0, 'wz:coisas:d': 0 } })
      );
    });
    expect(await screen.findByRole('button', { name: /responder A/i })).toBeTruthy();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('entrada fora do wizard (sem a chave) não mexe no passo', async () => {
    render(
      <Wizard<S>
        config={cfg}
        mode="edit"
        entities={{}}
        initialResourceId="7"
        initialState={{ a: true, b: true }}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /salvar e continuar/i }));
    await screen.findByRole('button', { name: /responder B/i });
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: { outra: 1 } }));
    });
    expect(screen.getByRole('button', { name: /responder B/i })).toBeTruthy();
  });
});
