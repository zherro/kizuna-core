import { beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn();
vi.mock('./auth', () => ({ getSession: () => getSession() }));

const { createSetPasswordHandler } = await import('./password-set');

function post(body: unknown): Request {
  return new Request('http://x/api/auth/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  getSession.mockReset();
});

describe('createSetPasswordHandler', () => {
  it('sem sessão: 401, sem chamar o banco', async () => {
    getSession.mockResolvedValue(null);
    const rpc = vi.fn();
    const h = createSetPasswordHandler(rpc);
    expect((await h.POST(post({ password: 'segredo1' }))).status).toBe(401);
    expect((await h.GET()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('senha curta: 400 antes do banco', async () => {
    getSession.mockResolvedValue({ user_id: 'u1' });
    const rpc = vi.fn();
    const res = await createSetPasswordHandler(rpc).POST(post({ password: '123' }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('cria a senha de quem não tem', async () => {
    getSession.mockResolvedValue({ user_id: 'u2' });
    const rpc = vi.fn(async () => Response.json({ ok: true, created: true }));
    const res = await createSetPasswordHandler(rpc).POST(post({ password: 'segredo1' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: 'Senha criada.', created: true });
    expect(rpc).toHaveBeenCalledWith(
      'fun_auth__set_password',
      { p_new: 'segredo1', p_current: null },
      { schema: 'auth' }
    );
  });

  it('senha atual errada vira mensagem clara', async () => {
    getSession.mockResolvedValue({ user_id: 'u3' });
    const rpc = vi.fn(async () => Response.json({ ok: false, reason: 'current_invalid' }));
    const res = await createSetPasswordHandler(rpc).POST(
      post({ password: 'segredo1', currentPassword: 'errada' })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('A senha atual não confere.');
  });

  it('GET diz se a conta tem senha', async () => {
    getSession.mockResolvedValue({ user_id: 'u4' });
    const rpc = vi.fn(async () => Response.json(false));
    const res = await createSetPasswordHandler(rpc).GET();
    expect(await res.json()).toEqual({ hasPassword: false });
  });
});
