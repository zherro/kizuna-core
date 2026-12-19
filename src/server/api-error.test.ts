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
