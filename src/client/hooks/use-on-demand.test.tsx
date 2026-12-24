// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useOnDemand } from './use-on-demand';

const Janela = () => null;

describe('useOnDemand', () => {
  it('não baixa nada até pedirem, e baixa uma vez só', async () => {
    const importer = vi.fn(async () => Janela);
    const { result } = renderHook(() => useOnDemand(importer));
    expect(result.current[0]).toBeNull();
    expect(importer).not.toHaveBeenCalled();

    await act(async () => void expect(await result.current[1]()).toBe(true));
    expect(result.current[0]).toBe(Janela);
    await act(async () => void expect(await result.current[1]()).toBe(true));
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('download falhou: avisa com `false`, não derruba a tela e o próximo pedido tenta de novo', async () => {
    const importer = vi
      .fn<() => Promise<typeof Janela>>()
      .mockRejectedValueOnce(new Error('chunk'))
      .mockResolvedValueOnce(Janela);
    const { result } = renderHook(() => useOnDemand(importer));

    await act(async () => void expect(await result.current[1]()).toBe(false));
    expect(result.current[0]).toBeNull();
    await act(async () => void expect(await result.current[1]()).toBe(true));
    expect(result.current[0]).toBe(Janela);
  });
});
