import { beforeEach, describe, expect, it, vi } from 'vitest';

// Captcha desligado e sem ticket de conta recriada: o teste é só a regra do aceite dos termos.
vi.mock('./captcha', () => ({ verifyCaptcha: vi.fn(async () => ({ ok: true })) }));
vi.mock('./account/report-recreation', () => ({ safeReportAccountRecreation: vi.fn() }));

const { createRegisterHandler } = await import('./auth-handlers');

function post(body: unknown): Request {
  return new Request('http://x/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const dados = { name: 'Ana', email: 'ana@exemplo.com', password: 'segredo1' };

// O signup falha de propósito: basta saber se o handler chegou a chamar o banco (passou do aceite).
const rpc = vi.fn(async () => Response.json({ message: 'falhou' }, { status: 400 }));

beforeEach(() => {
  rpc.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('createRegisterHandler — aceite dos termos', () => {
  it('padrão: sem acceptTerms recusa antes do banco', async () => {
    const res = await createRegisterHandler(rpc)(post(dados));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Você precisa aceitar os termos para criar a conta.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('padrão: com acceptTerms segue para o signup', async () => {
    await createRegisterHandler(rpc)(post({ ...dados, acceptTerms: true }));
    expect(rpc).toHaveBeenCalledWith(
      'fun_auth__signup_bootstrap',
      { p_login: dados.email, p_password: dados.password },
      expect.objectContaining({ schema: 'auth' })
    );
  });

  it('requireTerms: false — cadastra sem acceptTerms (o app colhe o aceite em outro passo)', async () => {
    await createRegisterHandler(rpc, { requireTerms: false })(post(dados));
    expect(rpc).toHaveBeenCalledWith(
      'fun_auth__signup_bootstrap',
      expect.anything(),
      expect.anything()
    );
  });

  it('requireTerms: false não relaxa o resto da validação', async () => {
    const res = await createRegisterHandler(rpc, { requireTerms: false })(
      post({ ...dados, password: '123' })
    );
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
