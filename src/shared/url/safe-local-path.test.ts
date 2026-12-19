import { describe, expect, it } from 'vitest';
import { isSafeLocalPath, safeLocalPathOr } from './safe-local-path';

describe('isSafeLocalPath', () => {
  it.each([
    '/%09/x.com',
    '/\t/x.com',
    '/\\x.com',
    '/\\\\x.com',
    '//x.com',
    '/%2F%2Fx.com',
    '/%2f/x.com',
    '/%5Cx.com',
    '/%0a/x.com',
    '/ /x.com',
    '/\n/x.com',
    'https://x.com',
    'javascript:alert(1)',
    'x.com',
    '',
    '/%E0%A4%A',
  ])('recusa %j', (v) => {
    expect(isSafeLocalPath(v)).toBe(false);
  });

  it.each([null, undefined, 42, {}])('recusa não-string %j', (v) => {
    expect(isSafeLocalPath(v)).toBe(false);
  });

  it.each([
    '/',
    '/painel?a=1',
    '/contratar#x',
    '/busca?q=pintor%20casa',
    '/boas-vindas?next=%2Fanuncios%2Fx',
    '/api/painel/modo?para=auto&next=%2Fpainel',
  ])('aceita %j', (v) => {
    expect(isSafeLocalPath(v)).toBe(true);
  });
});

describe('safeLocalPathOr', () => {
  it('usa o fallback quando inseguro', () => {
    expect(safeLocalPathOr('/%09/x.com', '/painel')).toBe('/painel');
    expect(safeLocalPathOr(undefined, undefined)).toBeUndefined();
    expect(safeLocalPathOr('/painel?a=1', '/')).toBe('/painel?a=1');
  });
});
