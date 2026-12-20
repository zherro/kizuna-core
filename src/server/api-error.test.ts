import { afterEach, describe, expect, it, vi } from 'vitest';
import { exposeErrorDetails, isAppRaisedPgError } from './api-error';

describe('exposeErrorDetails', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('desligado por padrão; liga com 1 ou true', () => {
    vi.stubEnv('API_EXPOSE_ERROR_DETAILS', '');
    expect(exposeErrorDetails()).toBe(false);
    vi.stubEnv('API_EXPOSE_ERROR_DETAILS', '0');
    expect(exposeErrorDetails()).toBe(false);
    vi.stubEnv('API_EXPOSE_ERROR_DETAILS', '1');
    expect(exposeErrorDetails()).toBe(true);
    vi.stubEnv('API_EXPOSE_ERROR_DETAILS', 'true');
    expect(exposeErrorDetails()).toBe(true);
  });
});

describe('isAppRaisedPgError', () => {
  it('só frases levantadas pelas funções do app', () => {
    for (const c of ['P0001', 'P0002', '22023', 'PT409']) expect(isAppRaisedPgError(c)).toBe(true);
    for (const c of ['23505', '42883', 'PGRST202', '42501', undefined, null, 1]) {
      expect(isAppRaisedPgError(c)).toBe(false);
    }
  });
});

describe('publicPgError', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('texto cru do banco vira o fallback (e vai para o log)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { publicPgError } = await import('./api-error');
    const out = publicPgError(
      { code: 'PGRST204', message: 'Could not find the "x" column of "files"', details: 'd' },
      'Nao foi possivel salvar o arquivo.'
    );
    expect(out).toEqual({ message: 'Nao foi possivel salvar o arquivo.' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('com API_EXPOSE_ERROR_DETAILS ligado (dev) passa tudo', async () => {
    vi.stubEnv('API_EXPOSE_ERROR_DETAILS', '1');
    const { publicPgError } = await import('./api-error');
    expect(
      publicPgError({ code: '42703', message: 'column a.b does not exist', hint: 'h' })
    ).toEqual({
      message: 'column a.b does not exist',
      code: '42703',
      details: 'h',
    });
  });

  it('upload: mensagem do storage não concatena mais o details cru', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { parsePgErrorMessage } = await import('./storage-service');
    expect(
      parsePgErrorMessage(
        {
          code: '23505',
          message: 'duplicate key value violates unique constraint "files_pkey"',
          details: 'Key (uid)=(1)',
        },
        'Nao foi possivel salvar o arquivo.'
      )
    ).not.toContain('Key (uid)');
    warn.mockRestore();
  }, 30_000);
});
