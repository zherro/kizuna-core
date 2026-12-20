import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./service-db', () => ({
  hasServiceAccess: () => true,
  serviceRpc: vi.fn(async () => new Response('null', { status: 200 })),
  serviceTable: vi.fn(),
}));

const fetchUserStatusViaService = vi.fn();
const fetchRefreshedClaimsViaService = vi.fn();
vi.mock('./account/session-revocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account/session-revocation')>()),
  fetchUserStatusViaService: (...args: unknown[]) => fetchUserStatusViaService(...args),
  fetchRefreshedClaimsViaService: (...args: unknown[]) => fetchRefreshedClaimsViaService(...args),
}));

const { createKizunaProxy, SESSION_COOKIE_CACHE_CONTROL } = await import('./proxy');
const { forgetSessionStatus } = await import('./account/session-revocation');

const SECRET = 'test-secret-com-mais-de-32-caracteres-ok';
const BASE = 'http://localhost:3000';
const nowSec = () => Math.floor(Date.now() / 1000);
const USER = 'user-cache-1';
const ROOT = 'root-cache-1';

const sign = (payload: Record<string, unknown>, secret = SECRET) =>
  jwt.sign(payload, secret, { algorithm: 'HS256' });
const userToken = () => sign({ user_id: USER, tenant_id: 't', iat: nowSec() - 60 });

function req(method: string, path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return new NextRequest(`${BASE}${path}`, { method, headers: cookie ? { cookie } : {} });
}

const okStatus = { isActive: true, sessionsRevokedAt: null, permsChangedAt: null };
const proxy = createKizunaProxy();

beforeEach(() => {
  vi.stubEnv('PGRST_JWT_SECRET', SECRET);
  vi.stubEnv('POSTGREST_URL', 'http://localhost:3001');
  forgetSessionStatus(USER);
  forgetSessionStatus(ROOT);
  fetchUserStatusViaService.mockReset().mockResolvedValue(okStatus);
  fetchRefreshedClaimsViaService.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('Cache-Control quando o proxy mexe no cookie de sessão', () => {
  it('é private, no-store', () => {
    expect(SESSION_COOKIE_CACHE_CONTROL).toBe('private, no-store');
  });

  // Páginas ISR públicas e a lista pública da API: são as respostas que um CDN guardaria.
  for (const path of ['/', '/anuncios/um-anuncio', '/contratar', '/api/resources/categories']) {
    it(`refresh de permissões em GET ${path} → Set-Cookie novo + private, no-store`, async () => {
      fetchUserStatusViaService.mockResolvedValue({
        ...okStatus,
        permsChangedAt: new Date().toISOString(),
      });
      fetchRefreshedClaimsViaService.mockResolvedValue({
        tenant_type: 'PF',
        is_root: false,
        perms: {},
      });
      const res = await proxy(req('GET', path, { session: userToken() }));
      expect(res.headers.get('x-middleware-next')).toBe('1');
      expect(res.cookies.get('session')?.value).toBeTruthy();
      expect(res.headers.get('cache-control')).toBe('private, no-store');
    });
  }

  it('cookie inválido apagado em página pública → private, no-store', async () => {
    const res = await proxy(
      req('GET', '/', { session: sign({ user_id: USER }, 'outro-segredo-qualquer-com-32-chars!') })
    );
    expect(res.cookies.get('session')?.maxAge).toBe(0);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('cookie inválido em rota protegida (redirect para /login) → private, no-store', async () => {
    const res = await proxy(req('GET', '/painel', { session: 'lixo' }));
    expect(res.status).toBe(307);
    expect(res.cookies.get('session')?.maxAge).toBe(0);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('volta do "ver como" para o root → private, no-store', async () => {
    const root = sign({
      user_id: ROOT,
      tenant_id: 't-root',
      is_root: true,
      iat: nowSec() - 60,
      exp: nowSec() + 3600,
    });
    const expirado = sign({
      user_id: USER,
      tenant_id: 't',
      impersonado_por: ROOT,
      impersonacao_log_id: 'log-x',
      iat: nowSec() - 3600,
      exp: nowSec() - 10,
    });
    const res = await proxy(req('GET', '/', { session: expirado, session_root: root }));
    expect(res.cookies.get('session')?.value).toBe(root);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('logado sem troca de cookie: não mexe no Cache-Control da rota', async () => {
    const res = await proxy(req('GET', '/', { session: userToken() }));
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(res.headers.get('cache-control')).toBeNull();
  });

  it('visitante sem cookie: não mexe no Cache-Control da rota', async () => {
    const res = await proxy(req('GET', '/'));
    expect(res.headers.get('cache-control')).toBeNull();
  });
});
