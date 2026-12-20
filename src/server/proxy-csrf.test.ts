import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Sem token de serviço: a revogação fica desligada e o teste não toca banco.
vi.mock('./service-db', () => ({
  hasServiceAccess: () => false,
  serviceRpc: vi.fn(),
  serviceTable: vi.fn(),
}));

const { createKizunaProxy, CSRF_REJECT_MESSAGE, DEFAULT_CSRF_EXEMPT_PATHS } =
  await import('./proxy');
const { verifySession } = await import('./auth');

const SECRET = 'test-secret-com-mais-de-32-caracteres-ok';
const BASE = 'https://app.exemplo.com.br';

function req(method: string, path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE}${path}`, { method, headers });
}

beforeEach(() => {
  vi.stubEnv('PGRST_JWT_SECRET', SECRET);
  vi.stubEnv('POSTGREST_URL', 'http://localhost:3001');
  vi.stubEnv('APP_URL', '');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function expectBlocked(res: Response) {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ message: CSRF_REJECT_MESSAGE });
  expect(res.headers.get('cache-control')).toBe('no-store');
}

describe('proxy — CSRF em /api', () => {
  const proxy = createKizunaProxy();

  it('recusa POST de outra origem', async () => {
    await expectBlocked(
      await proxy(req('POST', '/api/account/perfil', { origin: 'https://malicioso.com' }))
    );
  });

  it('recusa subdomínio (mesmo site, outra origem) e `Origin: null`', async () => {
    await expectBlocked(
      await proxy(req('DELETE', '/api/anuncios/1', { origin: 'https://x.exemplo.com.br' }))
    );
    await expectBlocked(await proxy(req('PATCH', '/api/anuncios/1', { origin: 'null' })));
  });

  it('deixa passar POST da mesma origem', async () => {
    const res = await proxy(req('POST', '/api/account/perfil', { origin: BASE }));
    expect(res.status).toBe(200);
  });

  it('aceita o host do x-forwarded-host e o do APP_URL', async () => {
    const viaProxy = await proxy(
      req('POST', '/api/contact', {
        origin: 'https://alo.com.br',
        'x-forwarded-host': 'alo.com.br',
      })
    );
    expect(viaProxy.status).toBe(200);
    vi.stubEnv('APP_URL', 'https://www.alo.com.br');
    const viaEnv = await proxy(req('POST', '/api/contact', { origin: 'https://www.alo.com.br' }));
    expect(viaEnv.status).toBe(200);
  });

  it('deixa passar POST sem Origin nem Sec-Fetch-Site (servidor, curl, app nativo)', async () => {
    const res = await proxy(req('POST', '/api/account/perfil'));
    expect(res.status).toBe(200);
  });

  it('sem Origin: recusa Sec-Fetch-Site cross-site e same-site; same-origin passa', async () => {
    await expectBlocked(
      await proxy(req('PUT', '/api/account/perfil', { 'sec-fetch-site': 'cross-site' }))
    );
    await expectBlocked(
      await proxy(req('POST', '/api/account/perfil', { 'sec-fetch-site': 'same-site' }))
    );
    const ok = await proxy(req('POST', '/api/account/perfil', { 'sec-fetch-site': 'same-origin' }));
    expect(ok.status).toBe(200);
  });

  it('GET/HEAD/OPTIONS de outra origem não são conferidos', async () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      const res = await proxy(
        req(method, '/api/public/anuncios', {
          origin: 'https://malicioso.com',
          'sec-fetch-site': 'cross-site',
        })
      );
      expect(res.status).toBe(200);
    }
  });

  it('fora de /api a trava não se aplica (server actions têm a checagem do Next)', async () => {
    const res = await proxy(req('POST', '/painel', { origin: 'https://malicioso.com' }));
    expect(res.status).not.toBe(403);
  });

  it('webhooks e cron do padrão passam mesmo de outra origem', async () => {
    for (const path of [
      '/api/contratacao/webhook/abacatepay',
      '/api/marketing/webhook/abacatepay',
      '/api/cron/avisos',
    ]) {
      const res = await proxy(
        req('POST', path, { origin: 'https://abacatepay.com', 'sec-fetch-site': 'cross-site' })
      );
      expect(res.status).toBe(200);
    }
  });

  it('lista do projeto: entrada sem `/` final vale o caminho exato, não o prefixo solto', async () => {
    const custom = createKizunaProxy({
      csrfExemptPaths: [...DEFAULT_CSRF_EXEMPT_PATHS, '/api/twilio/', '/api/whatsapp/eventos'],
    });
    const cross = { origin: 'https://api.twilio.com' };
    expect((await custom(req('POST', '/api/twilio/status', cross))).status).toBe(200);
    expect((await custom(req('POST', '/api/whatsapp/eventos', cross))).status).toBe(200);
    await expectBlocked(await custom(req('POST', '/api/whatsapp/eventos-falsos', cross)));
    await expectBlocked(await custom(req('POST', '/api/whatsapp/enviar', cross)));
    // Sem a lista do projeto, o Twilio não está isento.
    await expectBlocked(await proxy(req('POST', '/api/twilio/status', cross)));
  });
});

describe('JWT — algoritmo fixo em HS256', () => {
  it('verifySession recusa token HS512 mesmo com o segredo certo', () => {
    const hs256 = jwt.sign({ user_id: 'u1' }, SECRET, { algorithm: 'HS256' });
    const hs512 = jwt.sign({ user_id: 'u1' }, SECRET, { algorithm: 'HS512' });
    expect(verifySession(hs256)?.user_id).toBe('u1');
    expect(verifySession(hs512)).toBeNull();
  });

  it('o proxy trata sessão HS512 como inválida (cookie apagado)', async () => {
    const proxy = createKizunaProxy();
    const hs512 = jwt.sign({ user_id: 'u1', tenant_id: 't' }, SECRET, { algorithm: 'HS512' });
    const res = await proxy(req('GET', '/painel', { cookie: `session=${hs512}` }));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toContain('/login');
  });
});
