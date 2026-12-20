import { beforeEach, describe, expect, it, vi } from 'vitest';

// Captcha desligado e sem ticket de conta recriada: o teste é só a regra do aceite dos termos e do nome.
vi.mock('./captcha', () => ({ verifyCaptcha: vi.fn(async () => ({ ok: true })) }));
vi.mock('./account/report-recreation', () => ({ safeReportAccountRecreation: vi.fn() }));

// O cadastro assina o JWT com purpose=signup (migration 0060 do app recusa o cadastro direto).
process.env.PGRST_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres';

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
  vi.spyOn(console, 'info').mockImplementation(() => {});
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

  it('assina o signup com purpose=signup (o banco recusa o cadastro direto sem ele)', async () => {
    await createRegisterHandler(rpc)(post({ ...dados, acceptTerms: true }));
    const call = (rpc as ReturnType<typeof vi.fn>).mock.calls.find((c) => c[0] === 'fun_auth__signup_bootstrap');
    const bearer = String((call?.[2] as { auth?: string } | undefined)?.auth ?? '');
    const payload = JSON.parse(Buffer.from(bearer.replace(/^Bearer /, '').split('.')[1], 'base64url').toString());
    expect(payload).toMatchObject({ role: 'anon', purpose: 'signup' });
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

describe('createRegisterHandler — nome', () => {
  const semNome = { email: dados.email, password: dados.password };

  it('padrão: sem nome recusa antes do banco', async () => {
    const res = await createRegisterHandler(rpc, { requireTerms: false })(post(semNome));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Preencha nome, email e senha.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requireName: false — cadastra só com e-mail e senha (o app pede o nome depois)', async () => {
    await createRegisterHandler(rpc, { requireTerms: false, requireName: false })(
      post({ ...semNome, name: '   ' })
    );
    expect(rpc).toHaveBeenCalledWith(
      'fun_auth__signup_bootstrap',
      { p_login: dados.email, p_password: dados.password },
      expect.objectContaining({ schema: 'auth' })
    );
  });

  it('requireName: false ainda exige e-mail e senha', async () => {
    const res = await createRegisterHandler(rpc, { requireTerms: false, requireName: false })(
      post({ email: dados.email })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Preencha e-mail e senha.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('requireName: false — sem nome, a sessão usa o nome tirado do e-mail', async () => {
    const ok = vi.fn(async (name: string) =>
      name === 'fun_auth__signup_bootstrap'
        ? Response.json({ ok: true })
        : Response.json({ user_uid: 'u1', tenant_uid: 't1', tenant_type: 'PF', perms: {} })
    );
    process.env.JWT_SECRET ??= 'segredo-de-teste';
    const res = await createRegisterHandler(ok, { requireTerms: false, requireName: false })(
      post({ email: 'maria.silva@exemplo.com', password: dados.password })
    );
    expect(res.status).toBe(201);
    expect((await res.json()).user.display_name).toBe('Maria Silva');
  });
});
