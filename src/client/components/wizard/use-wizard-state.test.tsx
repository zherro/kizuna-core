// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { defineWizard } from './define-wizard';
import { useWizardState } from './use-wizard-state';

const submitResource = vi.fn();
vi.mock('../../../lib/resource-submit', () => ({
  submitResource: (...a: unknown[]) => submitResource(...a),
}));

const step = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  label: key,
  Component: () => null,
  ...extra,
});

function makeConfig(over = {}) {
  return defineWizard<{ name: string }>({
    resource: 'x',
    steps: ['a', 'b', 'c'],
    registry: {
      a: step('a', { canContinue: (c: any) => (c.state.name ?? '').length >= 2 }),
      b: step('b', { persist: vi.fn(async () => {}) }),
      c: step('c'),
    },
    ...over,
  } as any);
}

afterEach(() => cleanup());

describe('useWizardState', () => {
  it('goContinue bloqueia quando canContinue é falso', async () => {
    const { result } = renderHook(() =>
      useWizardState({
        config: makeConfig(),
        mode: 'create',
        entities: {},
        initialState: { name: '' },
        initialResourceId: null,
      })
    );
    await act(async () => {
      await result.current.goContinue();
    });
    expect(result.current.currentIndex).toBe(0);
  });

  it('goContinue roda persist e avança', async () => {
    const cfg = makeConfig();
    const { result } = renderHook(() =>
      useWizardState({
        config: cfg,
        mode: 'edit',
        entities: {},
        initialState: { name: 'ok' },
        initialResourceId: '1',
      })
    );
    await act(async () => {
      await result.current.goContinue();
    }); // a -> b
    await act(async () => {
      await result.current.goContinue();
    }); // b -> c, roda persist de b
    expect(result.current.currentIndex).toBe(2);
    expect(cfg.registry!.b.persist as any).toHaveBeenCalled();
  });

  it('initialRecord hidrata o baseline do persister (edit não reseta colunas)', async () => {
    submitResource.mockReset();
    submitResource.mockResolvedValue({
      ok: true,
      data: { item: { id: '7', status: 'active', description: 'D', title: 'novo' } },
    });
    const cfg = makeConfig({
      registry: {
        a: step('a', {
          persist: async (c: any) => {
            await c.persist({ title: 'novo' });
          },
        }),
        b: step('b'),
        c: step('c'),
      },
    });
    const { result } = renderHook(() =>
      useWizardState({
        config: cfg,
        mode: 'edit',
        entities: {},
        initialState: { name: 'ok' },
        initialResourceId: '7',
        initialRecord: { id: '7', status: 'active', description: 'D' },
      })
    );
    await act(async () => {
      await result.current.goContinue();
    });
    const call = submitResource.mock.calls[0][0];
    const payload = call.toPayload(call.values);
    expect(payload).toMatchObject({ status: 'active', description: 'D', title: 'novo' });
  });

  it('ctx.persist resolve com { ok, item } quando submitResource devolve o registro', async () => {
    submitResource.mockReset();
    submitResource.mockResolvedValue({ ok: true, data: { item: { id: '42', title: 'novo' } } });
    let persistResult: unknown;
    const cfg = makeConfig({
      registry: {
        a: step('a', {
          persist: async (c: any) => {
            persistResult = await c.persist({ title: 'novo' });
          },
        }),
        b: step('b'),
        c: step('c'),
      },
    });
    const { result } = renderHook(() =>
      useWizardState({
        config: cfg,
        mode: 'edit',
        entities: {},
        initialState: { name: 'ok' },
        initialResourceId: null,
      })
    );
    await act(async () => {
      await result.current.goContinue();
    });
    expect(persistResult).toEqual({ ok: true, item: { id: '42', title: 'novo' } });
  });

  it('jumpTo não passa de furthestIndex', async () => {
    const { result } = renderHook(() =>
      useWizardState({
        config: makeConfig(),
        mode: 'create',
        entities: {},
        initialState: { name: 'ok' },
        initialResourceId: '1',
      })
    );
    await act(async () => {
      await result.current.jumpTo(2);
    });
    expect(result.current.currentIndex).toBe(0); // furthest ainda é 0
  });

  it('jumpTo para frente respeita canContinue; com force pula sem validar', async () => {
    let valid = true;
    const persistA = vi.fn(async () => {});
    const cfg = makeConfig({
      registry: {
        a: step('a', { canContinue: () => valid, persist: persistA }),
        b: step('b'),
        c: step('c'),
      },
    });
    const { result } = renderHook(() =>
      useWizardState({
        config: cfg,
        mode: 'edit',
        entities: {},
        initialState: { name: 'ok' },
        initialResourceId: '1',
      })
    );
    await act(async () => {
      await result.current.goContinue();
    }); // a -> b (furthest = 1)
    await act(async () => {
      await result.current.jumpTo(0);
    }); // volta livre
    expect(result.current.currentIndex).toBe(0);
    persistA.mockClear();

    valid = false;
    await act(async () => {
      await result.current.jumpTo(1);
    });
    expect(result.current.currentIndex).toBe(0); // inválido: não avança
    expect(persistA).not.toHaveBeenCalled(); // nem grava o passo

    await act(async () => {
      await result.current.jumpTo(1, { force: true });
    });
    expect(result.current.currentIndex).toBe(1); // atalho de dev pula
  });
});

describe('useWizardState — revisão (`review`)', () => {
  type S = { name: string; photos: number; decision: string };
  function reviewConfig(persistB = vi.fn(async () => {}), persistD = vi.fn(async () => {})) {
    return defineWizard<S>({
      resource: 'x',
      steps: ['a', 'b', 'd'],
      registry: {
        a: step('a', { canContinue: (c: any) => (c.state.name ?? '').length >= 2 }),
        // ex.: "Fotos" — o autor não mandou nenhuma
        b: step('b', { canContinue: (c: any) => c.state.photos > 0, persist: persistB }),
        d: step('d', {
          reviewDecision: true,
          canContinue: (c: any) => Boolean(c.state.decision),
          persist: persistD,
        }),
      },
    } as any);
  }

  it('passos de conteúdo nunca travam o revisor; só o de decisão valida', async () => {
    const persistB = vi.fn(async () => {});
    const persistD = vi.fn(async () => {});
    const { result } = renderHook(() =>
      useWizardState<S>({
        config: reviewConfig(persistB, persistD),
        mode: 'review',
        entities: {},
        initialState: { name: '', photos: 0, decision: '' },
        initialResourceId: '169',
      })
    );
    expect(result.current.canContinue).toBe(true); // título vazio não prende
    await act(async () => {
      await result.current.goContinue();
    });
    expect(result.current.canContinue).toBe(true); // sem foto não prende
    await act(async () => {
      await result.current.goContinue();
    });
    expect(result.current.currentIndex).toBe(2);
    // não mexeu no passo b → não regravou
    expect(persistB).not.toHaveBeenCalled();
    // decisão: sem escolher, não conclui
    expect(result.current.canContinue).toBe(false);
    let r = { ok: true, href: null as string | null };
    await act(async () => {
      r = await result.current.finish();
    });
    expect(r.ok).toBe(false);
    expect(persistD).not.toHaveBeenCalled();
    act(() => result.current.patch({ decision: 'rejected' }));
    await act(async () => {
      r = await result.current.finish();
    });
    expect(r.ok).toBe(true);
    expect(persistD).toHaveBeenCalledTimes(1);
  });

  it('jumpTo direto para a decisão a partir do 1º passo ("Decidir")', async () => {
    const { result } = renderHook(() =>
      useWizardState<S>({
        config: reviewConfig(),
        mode: 'review',
        entities: {},
        initialState: { name: '', photos: 0, decision: '' },
        initialResourceId: '169',
      })
    );
    await act(async () => {
      await result.current.jumpTo(2);
    });
    expect(result.current.currentIndex).toBe(2);
  });

  it('passo que o revisor mudou regrava', async () => {
    const persistB = vi.fn(async () => {});
    const { result } = renderHook(() =>
      useWizardState<S>({
        config: reviewConfig(persistB),
        mode: 'review',
        entities: {},
        initialState: { name: 'ok', photos: 0, decision: '' },
        initialResourceId: '169',
      })
    );
    await act(async () => {
      await result.current.goContinue();
    });
    act(() => result.current.patch({ photos: 1 }));
    await act(async () => {
      await result.current.goContinue();
    });
    expect(persistB).toHaveBeenCalledTimes(1);
  });

  it('em edit a regra da foto continua valendo para o autor', async () => {
    const { result } = renderHook(() =>
      useWizardState<S>({
        config: reviewConfig(),
        mode: 'edit',
        entities: {},
        initialState: { name: 'ok', photos: 0, decision: '' },
        initialResourceId: '1',
      })
    );
    await act(async () => {
      await result.current.goContinue();
    });
    expect(result.current.currentIndex).toBe(1);
    expect(result.current.canContinue).toBe(false);
    await act(async () => {
      await result.current.goContinue();
    });
    expect(result.current.currentIndex).toBe(1);
  });
});

describe('useWizardState — avanço pela chave quando a lista cresce', () => {
  it('o passo que cria o registro avança para o seguinte a ELE, mesmo com passos novos', async () => {
    type S = { id: string | null };
    let created = false;
    const cfg = defineWizard<S>({
      resource: 'x',
      steps: ['a', 'cat', 'extra', 'loc'],
      registry: {
        a: step('a'),
        // cria o registro no meio do avanço → `extra` passa a existir ANTES de `loc`
        cat: step('cat', {
          persist: vi.fn(async () => {
            created = true;
          }),
        }),
        extra: step('extra', { enabled: () => created }),
        loc: step('loc'),
      },
    } as any);
    const { result, rerender } = renderHook(() =>
      useWizardState<S>({
        config: cfg,
        mode: 'create',
        entities: {},
        initialState: { id: null },
        initialResourceId: null,
      })
    );
    await act(async () => {
      await result.current.goContinue();
    }); // a -> cat
    expect(result.current.steps.map((s) => s.key)).toEqual(['a', 'cat', 'loc']);
    await act(async () => {
      await result.current.goContinue();
    }); // cat -> extra (o seguinte a cat na lista NOVA), não pula nem fica parado
    rerender();
    expect(result.current.steps[result.current.currentIndex]?.key).toBe('extra');
  });
});
