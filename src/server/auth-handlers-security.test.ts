import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';

// Segurança dos handlers de auth: senha mínima 8 só para senha nova, e-mail mascarado no erro do
// cadastro, captcha fail-closed virando 503 e logout revogando a sessão atual.
const verifyCaptcha = vi.fn(async (): Promise<unknown> => ({ ok: true }));
vi.mock('./captcha', () => ({ verifyCaptcha: () => verifyCaptcha() }));
vi.mock('./account/report-recreation', () => ({ safeReportAccountRecreation: vi.fn() }));
vi.mock('./ver-como-handlers', () => ({ restaurarRoot: vi.fn(async () => ({ ok: false })) }));

const SECRET = 'test-secret-with-enough-length-123456';
process.env.PGRST_JWT_SECRET = SECRET;

const { createLoginHandler, createLogoutHandler, createRegisterHandler, maskPgErrorText } =
  await import('./auth-handlers');
const { isSessionTokenRevoked } = await import('./account/session-revocation');
const { __resetLockout } = await import('./login-lockout');

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://x${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const failing = vi.fn(async () => Response.json({ message: 'falhou' }, { status: 400 }));

beforeEach(() => {
  failing.mockClear();
  verifyCaptcha.mockReset();
  verifyCaptcha.mockResolvedValue({ ok: true });
  __resetLockout();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

describe('senha mínima 8 só para senha nova', () => {
  const register = (password: string) =>
    createRegisterHandler(failing, { requireTerms: false })(
      post('/api/auth/register', { name: 'Ana', email: 'ana@exemplo.com', password })
    );

  it('cadastro com 7 caracteres → 400 com a mensagem nova, sem ir ao banco', async () => {
    const res = await register('abc1234');
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('A senha precisa ter pelo menos 8 caracteres.');
    expect(failing).not.toHaveBeenCalled();
  });

  it('cadastro com 8 segue; o trim continua igual ao do login', async () => {
    await register('  abcd1234  ');
    expect(failing).toHaveBeenCalledWith(
      'fun_auth__signup_bootstrap',
      { p_login: 'ana@exemplo.com', p_password: 'abcd1234' },
      expect.anything()
    );
  });

  it('login com senha antiga de 6 caracteres ainda chega ao banco', async () => {
    await createLoginHandler(failing)(
      post('/api/auth/login', { email: 'velho@exemplo.com', password: ' 123456 ' })
    );
    expect(failing).toHaveBeenCalledWith(
      'fun_auth__login_with_perms',
      { p_login: 'velho@exemplo.com', p_password: '123456' },
      expect.anything()
    );
  });
});

describe('e-mail mascarado no erro do cadastro', () => {
  it('maskPgErrorText', () => {
    expect(maskPgErrorText('Key (email)=(fulano@x.com) already exists.')).toBe(
      'Key (email)=(fu***@x.com) already exists.'
    );
    expect(maskPgErrorText('Key (cpf)=(12345678900) already exists.')).toBe(
      'Key (cpf)=(***) already exists.'
    );
    expect(maskPgErrorText('falhou para beltrano@y.com.br')).toBe('falhou para be***@y.com.br');
    expect(maskPgErrorText(undefined)).toBeUndefined();
  });

  it('duplicado: 409 e o log não leva o e-mail em claro', async () => {
    const dup = vi.fn(async () =>
      Response.json(
        {
          code: '23505',
          message: 'duplicate key value violates unique constraint "users_email_key"',
          details: 'Key (email)=(ana@exemplo.com) already exists.',
        },
        { status: 409 }
      )
    );
    const res = await createRegisterHandler(dup, { requireTerms: false })(
      post('/api/auth/register', { name: 'Ana', email: 'ana@exemplo.com', password: 'segredo12' })
    );
    expect(res.status).toBe(409);
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).not.toContain('ana@exemplo.com');
    expect(logged).toContain('an***@exemplo.com');
  });

  it('outro erro: a resposta e o log não levam o e-mail em claro', async () => {
    const other = vi.fn(async () =>
      Response.json(
        { code: 'P0001', message: 'erro', details: 'Key (login)=(ana@exemplo.com) is bad' },
        { status: 400 }
      )
    );
    const res = await createRegisterHandler(other, { requireTerms: false })(
      post('/api/auth/register', { name: 'Ana', email: 'ana@exemplo.com', password: 'segredo12' })
    );
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain('ana@exemplo.com');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('ana@exemplo.com');
  });
});

describe('captcha fail-closed', () => {
  it('Turnstile fora do ar em produção → 503 com a mensagem amigável', async () => {
    verifyCaptcha.mockResolvedValue({
      ok: false,
      reason: 'unavailable',
      message: 'Não deu para confirmar que você não é um robô. Tente de novo em instantes.',
    });
    const res = await createLoginHandler(failing)(
      post('/api/auth/login', { email: 'a@b.com', password: 'segredo12' })
    );
    expect(res.status).toBe(503);
    expect((await res.json()).message).toMatch(/não é um robô/);
    expect(failing).not.toHaveBeenCalled();
  });

  it('token inválido continua 400', async () => {
    verifyCaptcha.mockResolvedValue({ ok: false, reason: 'invalid' });
    const res = await createLoginHandler(failing)(
      post('/api/auth/login', { email: 'a@b.com', password: 'segredo12' })
    );
    expect(res.status).toBe(400);
  });
});

describe('logout revoga a sessão atual', () => {
  it('o JWT do cookie passa a valer como revogado; o cookie é apagado', async () => {
    const token = jwt.sign({ user_id: 'u-sair', tenant_id: 't1', role: 'auth_user' }, SECRET, {
      algorithm: 'HS256',
      expiresIn: '7d',
    });
    const { iat } = jwt.decode(token) as { iat: number };
    expect(isSessionTokenRevoked('u-sair', iat)).toBe(false);
    const res = await createLogoutHandler()(
      post('/api/auth/logout', {}, { cookie: `outro=1; session=${token}` })
    );
    expect(res.status).toBe(200);
    expect(isSessionTokenRevoked('u-sair', iat)).toBe(true);
    expect(res.headers.get('set-cookie')).toMatch(/session=;/);
  });

  it('sem cookie ou com token forjado: só apaga o cookie', async () => {
    const forged = jwt.sign({ user_id: 'u-forjado', tenant_id: 't1' }, 'outro-segredo-qualquer-123');
    const { iat } = jwt.decode(forged) as { iat: number };
    const res = await createLogoutHandler()(
      post('/api/auth/logout', {}, { cookie: `session=${forged}` })
    );
    expect(res.status).toBe(200);
    expect(isSessionTokenRevoked('u-forjado', iat)).toBe(false);
    expect((await createLogoutHandler()(post('/api/auth/logout', {}))).status).toBe(200);
  });
});
