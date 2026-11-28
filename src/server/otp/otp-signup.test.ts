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
