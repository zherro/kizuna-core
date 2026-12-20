import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.PGRST_JWT_SECRET = 'segredo-de-teste-com-32-caracteres!!';

const getSession = vi.fn();
const forgetSessionStatus = vi.fn();
vi.mock('./auth', async (importOriginal) => {
  const real = await importOriginal<typeof import('./auth')>();
  return { ...real, getSession: () => getSession() };
});
vi.mock('./account/session-revocation', () => ({
  forgetSessionStatus: (id: string) => forgetSessionStatus(id),
}));

const { createSetPasswordHandler, reissuedSessionToken, SET_PASSWORD_MAX_PER_USER } =
  await import('./password-set');

let ipSeq = 0;
function post(body: unknown, ip = `10.0.0.${++ipSeq % 250}`): Request {
  return new Request('http://x/api/auth/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

let userSeq = 0;
/** Usuário novo por teste: os limites são em memória do processo. */
function sessionFor(extra: Record<string, unknown> = {}) {
  return { user_id: `u-${++userSeq}`, tenant_id: 't1', role: 'auth_user', ...extra };
}

function sessionCookie(res: Response): string | null {
  const raw = res.headers.get('set-cookie') ?? '';
  const m = raw.match(/(?:^|,\s*)session=([^;]+)/);
  return m ? m[1]! : null;
}

beforeEach(() => {
  getSession.mockReset();
  forgetSessionStatus.mockReset();
});

describe('createSetPasswordHandler', () => {
  it('sem sessão: 401, sem chamar o banco', async () => {
    getSession.mockResolvedValue(null);
    const rpc = vi.fn();
    const h = createSetPasswordHandler(rpc);
    expect((await h.POST(post({ password: 'segredo12' }))).status).toBe(401);
    expect((await h.GET()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('senha curta: 400 antes do banco', async () => {
    getSession.mockResolvedValue(sessionFor());
    const rpc = vi.fn();
    const res = await createSetPasswordHandler(rpc).POST(post({ password: '123' }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('cria a senha de quem não tem', async () => {
    getSession.mockResolvedValue(sessionFor());
    const rpc = vi.fn(async () => Response.json({ ok: true, created: true }));
    const res = await createSetPasswordHandler(rpc).POST(post({ password: 'segredo12' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'Senha criada.', created: true });
    expect(rpc).toHaveBeenCalledWith(
      'fun_auth__set_password',
      { p_new: 'segredo12', p_current: null },
      { schema: 'auth' }
    );
  });

  it('troca: esquece o cache da revogação e reemite a sessão de quem trocou (iat >= revogação)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const iatAntigo = nowSec - 3600;
    const expAntigo = iatAntigo + 7 * 24 * 3600;
    const s = sessionFor({ display_name: 'Ana', iat: iatAntigo, exp: expAntigo });
    getSession.mockResolvedValue(s);
    // Relógio do banco 2 s adiantado: o iat novo não pode ficar antes da revogação.
    const revokedAt = nowSec + 2;
    const rpc = vi.fn(async () =>
      Response.json({ ok: true, created: false, revoked_at: revokedAt })
    );
    const res = await createSetPasswordHandler(rpc).POST(
      post({ password: 'nova-senha-1', currentPassword: 'velha-senha' })
    );
    expect(res.status).toBe(200);
    expect(forgetSessionStatus).toHaveBeenCalledWith(s.user_id);
    const token = sessionCookie(res);
    expect(token).toBeTruthy();
    const claims = jwt.verify(token!, process.env.PGRST_JWT_SECRET!) as Record<string, unknown>;
    expect(claims.user_id).toBe(s.user_id);
    expect(claims.display_name).toBe('Ana');
    expect(claims.iat).toBeGreaterThanOrEqual(revokedAt);
    // O mesmo checker do proxy: derruba só iat * 1000 < sessions_revoked_at.
    expect((claims.iat as number) * 1000 < revokedAt * 1000).toBe(false);
    expect(iatAntigo * 1000 < revokedAt * 1000).toBe(true);
    // A troca não estica a sessão.
    expect(claims.exp).toBe(expAntigo);
  });

  it('senha atual errada vira mensagem clara e não reemite sessão', async () => {
    getSession.mockResolvedValue(sessionFor());
    const rpc = vi.fn(async () => Response.json({ ok: false, reason: 'current_invalid' }));
    const res = await createSetPasswordHandler(rpc).POST(
      post({ password: 'segredo12', currentPassword: 'errada' })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('A senha atual não confere.');
    expect(sessionCookie(res)).toBeNull();
    expect(forgetSessionStatus).not.toHaveBeenCalled();
  });

  it('limite por conta: a 6ª tentativa em 15 min é 429 sem ir ao banco (mesmo trocando de IP)', async () => {
    getSession.mockResolvedValue(sessionFor());
    const rpc = vi.fn(async () => Response.json({ ok: false, reason: 'current_invalid' }));
    const h = createSetPasswordHandler(rpc);
    for (let i = 0; i < SET_PASSWORD_MAX_PER_USER; i++) {
      const r = await h.POST(post({ password: 'segredo12', currentPassword: `chute${i}` }));
      // o lockout progressivo (5 falhas → 1 min) pode responder 429 antes; nunca 200
      expect([400, 429]).toContain(r.status);
    }
    rpc.mockClear();
    const res = await h.POST(
      post({ password: 'segredo12', currentPassword: 'mais-um' }, '192.168.9.9')
    );
    expect(res.status).toBe(429);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('limite por IP: várias contas do mesmo IP param em 10 tentativas', async () => {
    const rpc = vi.fn(async () => Response.json({ ok: false, reason: 'current_invalid' }));
    const h = createSetPasswordHandler(rpc);
    const ip = '172.16.5.5';
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      getSession.mockResolvedValue(sessionFor());
      statuses.push(
        (await h.POST(post({ password: 'segredo12', currentPassword: 'x' }, ip))).status
      );
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('GET diz se a conta tem senha', async () => {
    getSession.mockResolvedValue(sessionFor());
    const rpc = vi.fn(async () => Response.json(false));
    const res = await createSetPasswordHandler(rpc).GET();
    expect(await res.json()).toEqual({ hasPassword: false });
  });
});

describe('reissuedSessionToken', () => {
  it('sem revoked_at usa o agora; sem exp cai no padrão de 7 dias', () => {
    const nowMs = Date.now();
    const t = reissuedSessionToken({ user_id: 'u', tenant_id: 't' }, null, nowMs);
    const c = jwt.decode(t) as Record<string, number>;
    expect(c.iat).toBe(Math.floor(nowMs / 1000));
    expect(c.exp - c.iat).toBe(7 * 24 * 3600);
  });
});
