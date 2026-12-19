import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const serviceRpc = vi.fn();
vi.mock('./service-db', () => ({
  hasServiceAccess: () => true,
  serviceRpc: (...args: unknown[]) => serviceRpc(...args),
  serviceTable: vi.fn(),
}));

const fetchUserStatusViaService = vi.fn();
const fetchRefreshedClaimsViaService = vi.fn();
vi.mock('./account/session-revocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./account/session-revocation')>()),
  fetchUserStatusViaService: (...args: unknown[]) => fetchUserStatusViaService(...args),
  fetchRefreshedClaimsViaService: (...args: unknown[]) => fetchRefreshedClaimsViaService(...args),
}));

const { createKizunaProxy } = await import('./proxy');
const { forgetSessionStatus } = await import('./account/session-revocation');

const SECRET = 'test-secret-com-mais-de-32-caracteres-ok';
const BASE = 'http://localhost:3000';
const nowSec = () => Math.floor(Date.now() / 1000);

const ALVO = 'alvo-1';
const ROOT = 'root-1';
const NORMAL = 'normal-1';

function sign(payload: Record<string, unknown>) {
  return jwt.sign(payload, SECRET, { algorithm: 'HS256' });
}

function impersonado(extra: Record<string, unknown> = {}) {
  return sign({
    user_id: ALVO,
    tenant_id: 't-alvo',
    display_name: 'Maria Souza',
    impersonado_por: ROOT,
    impersonado_por_nome: 'Suporte',
    impersonacao_log_id: 'log-1',
    iat: nowSec() - 60,
    exp: nowSec() + 1800,
    ...extra,
  });
}

function rootToken(extra: Record<string, unknown> = {}) {
  return sign({
    user_id: ROOT,
    tenant_id: 't-root',
    display_name: 'Suporte',
    is_root: true,
    iat: nowSec() - 60,
    exp: nowSec() + 7 * 24 * 3600,
    ...extra,
  });
}

function normalToken() {
  return sign({ user_id: NORMAL, tenant_id: 't-n', display_name: 'Zé', iat: nowSec() - 60 });
}

function req(method: string, path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  return new NextRequest(`${BASE}${path}`, {
    method,
    headers: cookie ? { cookie } : {},
  });
}

const okStatus = { isActive: true, sessionsRevokedAt: null, permsChangedAt: null };

beforeEach(() => {
  vi.stubEnv('PGRST_JWT_SECRET', SECRET);
  vi.stubEnv('POSTGREST_URL', 'http://localhost:3001');
  for (const id of [ALVO, ROOT, NORMAL]) forgetSessionStatus(id);
  fetchUserStatusViaService.mockReset().mockResolvedValue(okStatus);
  fetchRefreshedClaimsViaService.mockReset();
  serviceRpc.mockReset().mockResolvedValue(new Response('null', { status: 200 }));
});
afterEach(() => vi.unstubAllEnvs());

const proxy = createKizunaProxy();

describe('bloqueio só leitura', () => {
  it('POST em API com sessão impersonada → 403 com a mensagem exata', async () => {
    const res = await proxy(req('POST', '/api/resources/services', { session: impersonado() }));
    expect(res.status).toBe(403);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      message: 'Modo só leitura: você está vendo como Maria Souza. Nada foi salvo.',
    });
  });

  it('server action (POST em página do painel) → 403', async () => {
    const res = await proxy(req('POST', '/painel/contratacoes/abc', { session: impersonado() }));
    expect(res.status).toBe(403);
  });

  it('GET /painel impersonado passa', async () => {
    const res = await proxy(req('GET', '/painel', { session: impersonado() }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('POST /api/auth/logout impersonado passa', async () => {
    const res = await proxy(req('POST', '/api/auth/logout', { session: impersonado() }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
  });

  it('sessão normal + POST em API passa', async () => {
    const res = await proxy(req('POST', '/api/resources/services', { session: normalToken() }));
    expect(res.status).toBe(200);
  });

  it('bloqueia antes do guard do app', async () => {
    const guard = vi.fn(() => null);
    const res = await createKizunaProxy({ guard })(
      req('POST', '/api/resources/services', { session: impersonado() })
    );
    expect(res.status).toBe(403);
    expect(guard).not.toHaveBeenCalled();
  });
});

describe('revogação sem touch', () => {
  it('impersonado consulta o status com touch: false', async () => {
    await proxy(req('GET', '/painel', { session: impersonado() }));
    expect(fetchUserStatusViaService).toHaveBeenCalledWith(ALVO, { touch: false });
  });

  it('sessão normal consulta com touch: true', async () => {
    await proxy(req('GET', '/painel', { session: normalToken() }));
    expect(fetchUserStatusViaService).toHaveBeenCalledWith(NORMAL, { touch: true });
  });
});

describe('refresh de permissões', () => {
  it('mantém impersonado_por, impersonacao_log_id e exp', async () => {
    const exp = nowSec() + 1200;
    fetchUserStatusViaService.mockResolvedValue({
      ...okStatus,
      permsChangedAt: new Date().toISOString(),
    });
    fetchRefreshedClaimsViaService.mockResolvedValue({
      tenant_type: 'PF',
      is_root: false,
      perms: {},
    });
    const res = await proxy(req('GET', '/painel', { session: impersonado({ exp }) }));
    const cookie = res.cookies.get('session');
    expect(cookie?.value).toBeTruthy();
    const decoded = jwt.verify(cookie!.value, SECRET) as Record<string, unknown>;
    expect(decoded.impersonado_por).toBe(ROOT);
    expect(decoded.impersonacao_log_id).toBe('log-1');
    expect(decoded.exp).toBe(exp);
  });
});

describe('expiração volta para o root', () => {
  const expirado = () => impersonado({ iat: nowSec() - 3600, exp: nowSec() - 10 });

  it('expirado + session_root válido → sessão do root, session_root apagado, log encerrado', async () => {
    const root = rootToken();
    const res = await proxy(req('GET', '/painel', { session: expirado(), session_root: root }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(res.cookies.get('session')?.value).toBe(root);
    // Cookie de sessão do navegador, como o do login normal do root (sem maxAge).
    expect(res.cookies.get('session')?.maxAge).toBeUndefined();
    const rootCookie = res.cookies.get('session_root');
    expect(rootCookie?.value).toBe('');
    expect(rootCookie?.maxAge).toBe(0);
    // A página desta requisição já renderiza como root.
    const forwarded = res.headers.get('x-middleware-request-cookie') ?? '';
    expect(forwarded).toContain(`session=${root}`);
    expect(forwarded).not.toContain('session_root=');
    await vi.waitFor(() =>
      expect(serviceRpc).toHaveBeenCalledWith(
        'fn_auth__ver_como_fim',
        { p_log_id: 'log-1', p_motivo: 'expirou' },
        'auth'
      )
    );
  });

  it('falha ao encerrar o log não derruba a resposta', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    serviceRpc.mockRejectedValue(new Error('db fora'));
    const root = rootToken();
    const res = await proxy(req('GET', '/painel', { session: expirado(), session_root: root }));
    expect(res.cookies.get('session')?.value).toBe(root);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    warn.mockRestore();
  });

  it('expirado + session_root válido + escrita → 403, não executa como root, cookies trocados', async () => {
    for (const path of ['/api/resources/services', '/painel/contratacoes/abc']) {
      const guard = vi.fn(() => null);
      const root = rootToken();
      const res = await createKizunaProxy({ guard })(
        req('POST', path, { session: expirado(), session_root: root })
      );
      expect(res.status).toBe(403);
      // Troca de cookie de sessão: o proxy força `private, no-store`.
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(await res.json()).toEqual({
        message: 'A visualização terminou; você voltou para a sua conta. Nada foi salvo.',
      });
      // O handler não é alcançado: nada de NextResponse.next nem cookie do root repassado.
      expect(res.headers.get('x-middleware-next')).toBeNull();
      expect(res.headers.get('x-middleware-request-cookie')).toBeNull();
      expect(guard).not.toHaveBeenCalled();
      expect(res.cookies.get('session')?.value).toBe(root);
      expect(res.cookies.get('session_root')?.maxAge).toBe(0);
    }
  });

  it('expirado sem session_root → redirect para /login como hoje', async () => {
    const res = await proxy(req('GET', '/painel', { session: expirado() }));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
    expect(res.cookies.get('session')?.maxAge).toBe(0);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('expirado com assinatura inválida não usa o session_root', async () => {
    const forjado = jwt.sign(
      { user_id: ALVO, impersonado_por: ROOT, impersonacao_log_id: 'log-1', exp: nowSec() - 10 },
      'outro-segredo-qualquer-com-32-chars!!',
      { algorithm: 'HS256' }
    );
    const res = await proxy(req('GET', '/painel', { session: forjado, session_root: rootToken() }));
    expect(res.status).toBe(307);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('session_root que não é root (ou é impersonado) não vale', async () => {
    for (const root of [rootToken({ is_root: false }), rootToken({ impersonado_por: 'x' })]) {
      const res = await proxy(req('GET', '/painel', { session: expirado(), session_root: root }));
      expect(res.status).toBe(307);
    }
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('session_root de outro root (não quem iniciou a visão) não vale', async () => {
    const outroRoot = rootToken({ user_id: 'root-2' });
    const res = await proxy(
      req('GET', '/painel', { session: expirado(), session_root: outroRoot })
    );
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
    expect(res.cookies.get('session')?.maxAge).toBe(0);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('session_root expirado não vale', async () => {
    const root = rootToken({ iat: nowSec() - 3600, exp: nowSec() - 1 });
    const res = await proxy(req('GET', '/painel', { session: expirado(), session_root: root }));
    expect(res.status).toBe(307);
  });

  it('expirado sem impersonado_por não usa o session_root', async () => {
    const velho = sign({
      user_id: NORMAL,
      tenant_id: 't',
      iat: nowSec() - 3600,
      exp: nowSec() - 10,
    });
    const res = await proxy(req('GET', '/painel', { session: velho, session_root: rootToken() }));
    expect(res.status).toBe(307);
  });
});
