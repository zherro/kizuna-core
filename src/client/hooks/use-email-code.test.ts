// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useEmailCode, EMAIL_CODE_RESEND_KEY } from './use-email-code';

function stubFetch(status: number, body: unknown = {}) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useEmailCode', () => {
  it('request() ok: marca pedido, liga a espera e guarda no navegador', async () => {
    const fetch = stubFetch(200);
    const { result } = renderHook(() => useEmailCode());
    let ok = false;
    await act(async () => {
      ok = await result.current.request();
    });
    expect(ok).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/onboarding/email/request-code', { method: 'POST' });
    expect(result.current.requested).toBe(true);
    expect(result.current.resendIn).toBe(60);
    expect(localStorage.getItem(EMAIL_CODE_RESEND_KEY)).toContain('until');
  });

  it('request() dentro da espera não chama a API', async () => {
    localStorage.setItem(EMAIL_CODE_RESEND_KEY, JSON.stringify({ until: Date.now() + 30_000 }));
    const fetch = stubFetch(200);
    const { result } = renderHook(() => useEmailCode());
    await act(async () => {
      await result.current.request();
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('restaura o estado "código pedido" depois de montar', async () => {
    vi.useFakeTimers();
    localStorage.setItem(EMAIL_CODE_RESEND_KEY, JSON.stringify({ until: Date.now() + 30_000 }));
    const { result } = renderHook(() => useEmailCode());
    expect(result.current.requested).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.requested).toBe(true);
    expect(result.current.resendIn).toBe(30);
  });

  it('verify() com código inválido não chama a API e explica', async () => {
    const fetch = stubFetch(200);
    const { result } = renderHook(() => useEmailCode());
    await act(async () => {
      await result.current.verify('12a');
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(result.current.error).toMatch(/6 números/);
  });

  it('verify() ok: confirma e limpa a espera', async () => {
    localStorage.setItem(EMAIL_CODE_RESEND_KEY, JSON.stringify({ until: Date.now() + 30_000 }));
    stubFetch(200);
    const { result } = renderHook(() => useEmailCode());
    await act(async () => {
      await result.current.verify(' 123456 ');
    });
    expect(result.current.verified).toBe(true);
    expect(localStorage.getItem(EMAIL_CODE_RESEND_KEY)).toBeNull();
  });

  it('erro da API vira a frase do servidor', async () => {
    stubFetch(400, { error: 'Código expirado.' });
    const { result } = renderHook(() => useEmailCode());
    await act(async () => {
      await result.current.verify('123456');
    });
    expect(result.current.verified).toBe(false);
    expect(result.current.error).toBe('Código expirado.');
  });

  it('401 chama onUnauthorized', async () => {
    stubFetch(401);
    const onUnauthorized = vi.fn();
    const { result } = renderHook(() => useEmailCode({ onUnauthorized }));
    await act(async () => {
      await result.current.request();
    });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it('sem conexão vira frase amigável', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')))
    );
    const { result } = renderHook(() => useEmailCode());
    await act(async () => {
      await result.current.request();
    });
    expect(result.current.error).toMatch(/Sem conexão/);
  });
});
