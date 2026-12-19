import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth', () => ({ getAuthHeaderFromCookies: async () => null }));

import { buildCurlCommand, debugHttpEnabled, maskHeaderValue } from './conn';

describe('DEBUG_HTTP', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('nunca loga a credencial inteira', () => {
    expect(maskHeaderValue('Authorization', 'Bearer eyJabc.def.ghi')).toBe('Bearer ***');
    expect(maskHeaderValue('cookie', 'sid=1')).toBe('***');
    expect(maskHeaderValue('Accept', 'application/json')).toBe('application/json');
    const h = new Headers({ Authorization: 'Bearer eyJabc.def.ghi', Accept: 'application/json' });
    const curl = buildCurlCommand('http://pgrst/rpc/x', 'POST', h, '{}');
    expect(curl).not.toContain('eyJabc');
    expect(curl).toContain('authorization: Bearer ***');
  });

  it('é ignorado em produção', () => {
    vi.stubEnv('DEBUG_HTTP', '1');
    vi.stubEnv('NODE_ENV', 'production');
    expect(debugHttpEnabled()).toBe(false);
    vi.stubEnv('NODE_ENV', 'development');
    expect(debugHttpEnabled()).toBe(true);
    vi.stubEnv('DEBUG_HTTP', '');
    expect(debugHttpEnabled()).toBe(false);
  });
});
