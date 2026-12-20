import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOtpRequestHandler, createOtpVerifyHandler, hashOtpCode } from '../otp-handlers';

/** Propósito `signup` (sql/0121): prova o celular sem criar nem ligar conta. */
const config = { providers: ['log'] };

function req(body: unknown): Request {
  return new Request('http://x/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.9' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.stubEnv('PGRST_JWT_SECRET', 'segredo-de-teste-com-tamanho-suficiente');
  vi.stubEnv('NODE_ENV', 'test');
});

describe('otp signup', () => {
  it('verify: passa o propósito signup à RPC e devolve o número, sem sessão', async () => {
    const rpc = vi.fn(async () => Response.json({ ok: true, phone: '+5565999990001' }));
    const res = await createOtpVerifyHandler(rpc, { config })(
      req({ phone: '(65) 99999-0001', code: '123456', purpose: 'signup' })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: 'Celular confirmado.',
      phone: '+5565999990001',
      verified: true,
    });
    expect(res.headers.get('set-cookie')).toBeNull();
    const [nome, payload] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(nome).toBe('fun_auth__otp_verify');
    expect(payload.p_purpose).toBe('signup');
    expect(payload.p_user_uid).toBeNull();
    expect(payload.p_code_hash).toBe(hashOtpCode('+5565999990001', 'signup', '123456'));
  });

  it('verify: código errado continua erro', async () => {
    const rpc = vi.fn(async () => Response.json({ ok: false, reason: 'invalid' }));
    const res = await createOtpVerifyHandler(rpc, { config })(
      req({ phone: '(65) 99999-0002', code: '000000', purpose: 'signup' })
    );
    expect(res.status).toBe(400);
  });

  it('request: cria o desafio com o propósito signup e sem usuário', async () => {
    const rpc = vi.fn(async () => Response.json('id'));
    const res = await createOtpRequestHandler(rpc, { config })(
      req({ phone: '(65) 99999-0003', purpose: 'signup' })
    );
    expect(res.status).toBe(200);
    const [, payload] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(payload.p_purpose).toBe('signup');
    expect(payload.p_user_uid).toBeNull();
  });
});

describe('otp: mensagens para quem lê no celular', () => {
  const erro = (reason: string) => vi.fn(async () => Response.json({ ok: false, reason }));

  it.each([
    ['invalid', 400, 'Código errado. Confira os números e tente de novo.'],
    ['expired', 400, 'Esse código venceu. Peça um novo.'],
    ['too_many_attempts', 429, 'Você errou o código muitas vezes. Peça um novo.'],
  ])('verify %s → %i com texto acentuado e próximo passo', async (reason, status, message) => {
    const res = await createOtpVerifyHandler(erro(reason), { config })(
      req({ phone: '(65) 99999-0010', code: '000000' })
    );
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ message, reason });
  });

  it('verify: código incompleto diz quantos números faltam digitar', async () => {
    const res = await createOtpVerifyHandler(vi.fn(), { config })(
      req({ phone: '(65) 99999-0011', code: '12' })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Digite o celular e os 6 números do código.');
  });

  it('request: cooldown diz quanto esperar', async () => {
    const rpc = vi.fn(async () => Response.json({ message: 'otp_cooldown' }, { status: 400 }));
    const res = await createOtpRequestHandler(rpc, { config: { ...config, cooldownSec: 90 } })(
      req({ phone: '(65) 99999-0012' })
    );
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('90');
    expect((await res.json()).message).toBe('Espere 2 minutos para pedir outro código.');
  });
});

describe('otp: skipCaptcha (rota que já conferiu o captcha antes)', () => {
  function reqIp(body: unknown): Request {
    return new Request('http://x/api/auth/otp/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.77' },
      body: JSON.stringify(body),
    });
  }

  beforeEach(() => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'segredo');
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site');
    vi.stubEnv('AUTH_CAPTCHA_ENABLED', 'true');
  });

  it('sem a opção, captcha ligado e sem token → 400', async () => {
    const rpc = vi.fn(async () => Response.json('id'));
    const res = await createOtpRequestHandler(rpc, { config })(reqIp({ phone: '(65) 99999-0020' }));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('com skipCaptcha, não confere de novo (o token do Turnstile vale uma vez só)', async () => {
    const rpc = vi.fn(async () => Response.json('id'));
    const res = await createOtpRequestHandler(rpc, { config, skipCaptcha: true })(
      reqIp({ phone: '(65) 99999-0021' })
    );
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
