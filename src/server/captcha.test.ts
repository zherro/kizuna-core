import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPTCHA_UNAVAILABLE_MESSAGE, isCaptchaEnabled, verifyCaptcha } from './captcha';

// Isola do kizuna.config.json do projeto que roda os testes (ele pode desligar o captcha com
// `auth.captchaEnabled: false`); aqui só as envs decidem.
vi.mock('@/../kizuna.config.json', () => ({ default: {} }));

const ORIGINAL_ENV = { ...process.env };

function enableEnv() {
  process.env.TURNSTILE_SECRET_KEY = 'secret';
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site';
  delete process.env.AUTH_CAPTCHA_ENABLED;
}

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV };
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  delete process.env.AUTH_CAPTCHA_ENABLED;
  delete process.env.TURNSTILE_FAIL_OPEN;
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('isCaptchaEnabled', () => {
  it('false sem keys', () => {
    expect(isCaptchaEnabled()).toBe(false);
  });
  it('false com só a secret key', () => {
    process.env.TURNSTILE_SECRET_KEY = 'secret';
    expect(isCaptchaEnabled()).toBe(false);
  });
  it('true com as duas keys', () => {
    enableEnv();
    expect(isCaptchaEnabled()).toBe(true);
  });
  it('false quando AUTH_CAPTCHA_ENABLED === "false"', () => {
    enableEnv();
    process.env.AUTH_CAPTCHA_ENABLED = 'false';
    expect(isCaptchaEnabled()).toBe(false);
  });
});

describe('verifyCaptcha', () => {
  it('no-op quando desabilitado', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyCaptcha(undefined)).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('missing quando habilitado e sem token', async () => {
    enableEnv();
    expect(await verifyCaptcha(undefined)).toEqual({ ok: false, reason: 'missing' });
  });

  it('ok quando o Turnstile responde success: true', async () => {
    enableEnv();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({ success: true }) }))
    );
    expect(await verifyCaptcha('tok', '1.2.3.4')).toEqual({ ok: true });
  });

  it('invalid quando o Turnstile responde success: false', async () => {
    enableEnv();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({ success: false }) }))
    );
    expect(await verifyCaptcha('tok')).toEqual({ ok: false, reason: 'invalid' });
  });

  function networkDown() {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      })
    );
  }

  it('fora de produção: fail-open quando o fetch lança (rede/timeout)', async () => {
    enableEnv();
    process.env.NODE_ENV = 'test';
    networkDown();
    expect(await verifyCaptcha('tok')).toEqual({ ok: true });
  });

  it('produção: fail-closed quando o fetch lança, com mensagem amigável', async () => {
    enableEnv();
    process.env.NODE_ENV = 'production';
    networkDown();
    expect(await verifyCaptcha('tok')).toEqual({
      ok: false,
      reason: 'unavailable',
      message: CAPTCHA_UNAVAILABLE_MESSAGE,
    });
  });

  it('produção: 5xx do Turnstile também recusa', async () => {
    enableEnv();
    process.env.NODE_ENV = 'production';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ status: 503, json: async () => ({}) }))
    );
    expect(await verifyCaptcha('tok')).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('produção + TURNSTILE_FAIL_OPEN=1: volta a deixar passar (emergência)', async () => {
    enableEnv();
    process.env.NODE_ENV = 'production';
    process.env.TURNSTILE_FAIL_OPEN = '1';
    networkDown();
    expect(await verifyCaptcha('tok')).toEqual({ ok: true });
  });

  it('produção sem as keys: captcha desligado, nem consulta', async () => {
    process.env.NODE_ENV = 'production';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyCaptcha(undefined)).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
