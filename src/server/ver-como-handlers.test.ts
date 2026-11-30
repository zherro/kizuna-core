import jwt from 'jsonwebtoken';
import type { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const jar: Record<string, string> = {};
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name in jar ? { name, value: jar[name] } : undefined),
  }),
}));

const serviceRpc = vi.fn();
vi.mock('./service-db', () => ({ serviceRpc }));

const { createVerComoInicioHandler, createVerComoSairHandler } =
  await import('./ver-como-handlers');
const { createLogoutHandler, createMeHandler } = await import('./auth-handlers');
const { signSession } = await import('./auth');

const SECRET = 'test-secret';
const ROOT_ID = '11111111-1111-4111-8111-111111111111';
const ALVO_ID = '22222222-2222-4222-8222-222222222222';
const ALVO_TENANT = '33333333-3333-4333-8333-333333333333';
const LOG_ID = '44444444-4444-4444-8444-444444444444';

function rootToken(extra: Record<string, unknown> = {}) {
  return signSession({
    user_id: ROOT_ID,
    tenant_id: 'root-tenant',
    is_root: true,
    login: 'root@x.com',
    display_name: 'Root Suporte',
    ...extra,
  });
}

function impersonadaToken(extra: Record<string, unknown> = {}) {
  return signSession(
    {
      user_id: ALVO_ID,
      tenant_id: ALVO_TENANT,
      is_root: false,
      login: 'ana@x.com',
      display_name: 'Ana',
      impersonado_por: ROOT_ID,
      impersonado_por_nome: 'Root Suporte',
      impersonacao_log_id: LOG_ID,
      ...extra,
    },
    '30m'
  );
}

function post(url: string, body?: unknown) {
  return new Request(`http://localhost:3000${url}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'vitest-ua',
      'x-real-ip': '9.9.9.9',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function cookie(res: Response, name: string) {
  return (res as NextResponse).cookies.get(name);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.stubEnv('PGRST_JWT_SECRET', SECRET);
  for (const k of Object.keys(jar)) delete jar[k];
  serviceRpc.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('início (POST /api/admin/ver-como)', () => {
  it('root: sessão do alvo por 30 min e token do root guardado em session_root', async () => {
    const original = rootToken();
    jar.session = original;
    serviceRpc.mockResolvedValue(
      json({
        user_uid: ALVO_ID,
        tenant_uid: ALVO_TENANT,
        tenant_type: 'PRESTADOR',
        is_root: false,
        login: 'ana.souza@x.com',
        perms: { services: { read: true } },
        log_id: LOG_ID,
      })
    );

    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ redirect: '/painel' });
    expect(serviceRpc).toHaveBeenCalledWith(
      'fn_auth__ver_como_inicio',
      { p_root: ROOT_ID, p_alvo: ALVO_ID, p_ip: '9.9.9.9', p_user_agent: 'vitest-ua' },
      'auth'
    );

    const sess = cookie(res, 'session');
    expect(sess?.httpOnly).toBe(true);
    expect(sess?.maxAge).toBeUndefined();
    expect(sess?.expires).toBeUndefined();
    const payload = jwt.verify(sess!.value, SECRET) as Record<string, unknown> & {
      exp: number;
      iat: number;
    };
    expect(payload).toMatchObject({
      user_id: ALVO_ID,
      tenant_id: ALVO_TENANT,
      tenant_type: 'PRESTADOR',
      is_root: false,
      login: 'ana.souza@x.com',
      display_name: 'Ana Souza',
      perms: { services: { read: true } },
      impersonado_por: ROOT_ID,
      impersonado_por_nome: 'Root Suporte',
      impersonacao_log_id: LOG_ID,
    });
    expect(payload.exp - payload.iat).toBe(1800);

    const guardado = cookie(res, 'session_root');
    expect(guardado?.value).toBe(original);
    expect(guardado).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    expect(guardado?.maxAge).toBeUndefined();
  });

  it('não-root → 403', async () => {
    jar.session = rootToken({ is_root: false });
    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ message: 'Só root pode ver como outro usuário.' });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('sem sessão → 403', async () => {
    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );
    expect(res.status).toBe(403);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('de dentro de outra impersonação → 403', async () => {
    jar.session = rootToken({ impersonado_por: 'outro-root' });
    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ message: 'Só root pode ver como outro usuário.' });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('user_id não-UUID → 400', async () => {
    jar.session = rootToken();
    const res = await createVerComoInicioHandler()(post('/api/admin/ver-como', { user_id: 'abc' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ message: 'Conta inválida.' });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('banco recusa → 403 com a mensagem do banco, sem cookies', async () => {
    jar.session = rootToken();
    serviceRpc.mockResolvedValue(
      json({ code: '42501', message: 'Não dá para ver como outro root.' }, 403)
    );
    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ message: 'Não dá para ver como outro root.' });
    expect(cookie(res, 'session')).toBeUndefined();
    expect(cookie(res, 'session_root')).toBeUndefined();
  });

  it('403 do banco que não é uma recusa da 0123 → mensagem genérica', async () => {
    jar.session = rootToken();
    serviceRpc.mockResolvedValue(
      json(
        { code: '42501', message: 'permission denied for function fn_auth__ver_como_inicio' },
        403
      )
    );
    const res = await createVerComoInicioHandler()(
      post('/api/admin/ver-como', { user_id: ALVO_ID })
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      message: 'Não foi possível ver como este usuário agora.',
    });
    expect(cookie(res, 'session')).toBeUndefined();
  });
});

describe('sair (POST /api/admin/ver-como/sair)', () => {
  it('restaura o root, apaga session_root, fecha o log e volta para a ficha do alvo', async () => {
    const original = rootToken();
    jar.session = impersonadaToken();
    jar.session_root = original;

    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      redirect: `/painel/administracao/usuarios/${ALVO_ID}`,
    });
    expect(cookie(res, 'session')?.value).toBe(original);
    expect(cookie(res, 'session')?.maxAge).toBeUndefined();
    expect(cookie(res, 'session_root')).toMatchObject({ value: '', maxAge: 0 });
    expect(serviceRpc).toHaveBeenCalledWith(
      'fn_auth__ver_como_fim',
      { p_log_id: LOG_ID, p_motivo: 'sair' },
      'auth'
    );
  });

  it('falha ao fechar o log só avisa: a volta ao root acontece', async () => {
    const warn = vi.mocked(console.warn);
    const original = rootToken();
    jar.session = impersonadaToken();
    jar.session_root = original;
    serviceRpc.mockRejectedValue(new Error('rede'));

    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));

    expect(res.status).toBe(200);
    expect(cookie(res, 'session')?.value).toBe(original);
    expect(warn).toHaveBeenCalled();
  });

  it('session_root adulterado → apaga os dois cookies e manda para /login', async () => {
    jar.session = impersonadaToken();
    jar.session_root = `${rootToken()}x`;

    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));

    expect(await res.json()).toMatchObject({ redirect: '/login' });
    expect(cookie(res, 'session')).toMatchObject({ value: '', maxAge: 0 });
    expect(cookie(res, 'session_root')).toMatchObject({ value: '', maxAge: 0 });
    expect(serviceRpc).toHaveBeenCalledWith(
      'fn_auth__ver_como_fim',
      { p_log_id: LOG_ID, p_motivo: 'sair' },
      'auth'
    );
  });

  it('session_root de outro root → apaga os dois cookies e manda para /login', async () => {
    jar.session = impersonadaToken();
    jar.session_root = rootToken({ user_id: '55555555-5555-4555-8555-555555555555' });

    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));

    expect(await res.json()).toMatchObject({ redirect: '/login' });
    expect(cookie(res, 'session')).toMatchObject({ value: '', maxAge: 0 });
    expect(cookie(res, 'session_root')).toMatchObject({ value: '', maxAge: 0 });
  });

  it('session_root que não é root → apaga os dois cookies e manda para /login', async () => {
    jar.session = impersonadaToken();
    jar.session_root = rootToken({ is_root: false });

    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));

    expect(await res.json()).toMatchObject({ redirect: '/login' });
    expect(cookie(res, 'session')).toMatchObject({ value: '', maxAge: 0 });
  });

  it('sessão não impersonada → 400 sem mexer em cookies', async () => {
    jar.session = rootToken();
    const res = await createVerComoSairHandler()(post('/api/admin/ver-como/sair'));
    expect(res.status).toBe(400);
    expect(cookie(res, 'session')).toBeUndefined();
    expect(serviceRpc).not.toHaveBeenCalled();
  });
});

describe('logout', () => {
  it('impersonado: restaura o root com motivo logout', async () => {
    const original = rootToken();
    jar.session = impersonadaToken();
    jar.session_root = original;

    const res = await createLogoutHandler()(post('/api/auth/logout'));

    expect(await res.json()).toEqual({
      message: 'Você voltou para a sua conta.',
      redirect: `/painel/administracao/usuarios/${ALVO_ID}`,
    });
    expect(cookie(res, 'session')?.value).toBe(original);
    expect(cookie(res, 'session_root')).toMatchObject({ value: '', maxAge: 0 });
    expect(serviceRpc).toHaveBeenCalledWith(
      'fn_auth__ver_como_fim',
      { p_log_id: LOG_ID, p_motivo: 'logout' },
      'auth'
    );
  });

  it('normal: apaga session como sempre', async () => {
    jar.session = rootToken();
    const res = await createLogoutHandler()(post('/api/auth/logout'));
    expect(await res.json()).toEqual({ message: 'Logout realizado com sucesso.' });
    expect(cookie(res, 'session')).toMatchObject({ value: '', maxAge: 0 });
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('normal: apaga também um session_root que tenha sobrado', async () => {
    jar.session = rootToken();
    jar.session_root = rootToken();
    const res = await createLogoutHandler()(post('/api/auth/logout'));
    expect(cookie(res, 'session_root')).toMatchObject({ value: '', maxAge: 0, path: '/' });
  });
});

describe('/me', () => {
  it('impersonado devolve impersonado_por_nome', async () => {
    jar.session = impersonadaToken();
    const res = await createMeHandler()();
    const { user } = (await res.json()) as { user: Record<string, unknown> };
    expect(user).toMatchObject({ user_id: ALVO_ID, impersonado_por_nome: 'Root Suporte' });
  });

  it('normal não traz impersonado_por_nome', async () => {
    jar.session = rootToken();
    const res = await createMeHandler()();
    const { user } = (await res.json()) as { user: Record<string, unknown> };
    expect(user).not.toHaveProperty('impersonado_por_nome');
  });
});
