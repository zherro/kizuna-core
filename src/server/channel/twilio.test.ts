import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OtpPayload } from '../otp/types';
import { createTwilioChannel, toE164 } from './twilio';

const SID = 'AC00000000000000000000000000000000';
const BASE_ENV = {
  TWILIO_ACCOUNT_SID: SID,
  TWILIO_AUTH_TOKEN: 'token-teste',
  TWILIO_WHATSAPP_FROM: '+15550001111',
  TWILIO_WHATSAPP_OTP_CONTENT_SID: 'HX_auth',
  TWILIO_WHATSAPP_TEMPLATES: JSON.stringify({ aviso_pago: 'HX_pago' }),
  TWILIO_SMS_FROM: '+15550002222',
};

const payload: OtpPayload = {
  phone: '+5565999998888',
  code: '482913',
  expiresInSec: 300,
  purpose: 'login',
  locale: 'pt-BR',
  requestId: 'r1',
};

type Call = { url: string; init: RequestInit; form: URLSearchParams };

/** fetch falso: guarda as chamadas e responde o que o teste mandar. Nunca vai à rede. */
function fakeFetch(status = 201, body: unknown = { sid: 'SM123', status: 'queued' }) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init!, form: new URLSearchParams(String(init!.body)) });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

function channel(
  transport: 'whatsapp' | 'sms',
  env: Record<string, string | undefined> = BASE_ENV,
  f = fakeFetch()
) {
  return { ch: createTwilioChannel({ transport, env: () => env, fetch: f.fn }), ...f };
}

afterEach(() => vi.restoreAllMocks());

describe('toE164', () => {
  it.each([
    ['+5565999998888', '+5565999998888'],
    ['5565999998888', '+5565999998888'],
    ['whatsapp:+5565999998888', '+5565999998888'],
    ['123', null],
    ['', null],
  ])('%s → %s', (input, out) => expect(toE164(input)).toBe(out));
});

describe('twilio-whatsapp: código', () => {
  it('manda o modelo de autenticação com o código em {{1}}', async () => {
    const { ch, calls } = channel('whatsapp');
    await expect(ch.sendCode(payload)).resolves.toEqual({
      ok: true,
      provider: 'twilio-whatsapp',
      messageId: 'SM123',
    });
    expect(calls).toHaveLength(1);
    const { url, init, form } = calls[0];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from(`${SID}:token-teste`).toString('base64')}`
    );
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(form.get('To')).toBe('whatsapp:+5565999998888');
    expect(form.get('From')).toBe('whatsapp:+15550001111');
    expect(form.get('ContentSid')).toBe('HX_auth');
    expect(JSON.parse(form.get('ContentVariables')!)).toEqual({ '1': '482913' });
    expect(form.has('Body')).toBe(false); // texto mora no modelo aprovado, não no código
  });

  it('com Messaging Service: usa o MG e a validade do código na fila', async () => {
    const { ch, calls } = channel('whatsapp', {
      ...BASE_ENV,
      TWILIO_WHATSAPP_FROM: '',
      TWILIO_WHATSAPP_MESSAGING_SERVICE_SID: 'MG_wa',
    });
    await ch.sendCode(payload);
    expect(calls[0].form.get('MessagingServiceSid')).toBe('MG_wa');
    expect(calls[0].form.has('From')).toBe(false);
    expect(calls[0].form.get('ValidityPeriod')).toBe('300');
  });

  it('erro da Twilio vira ok:false sem vazar o telefone', async () => {
    const f = fakeFetch(400, {
      code: 21211,
      message: "The 'To' number +5565999998888 is not a valid phone number.",
      status: 400,
    });
    const { ch } = channel('whatsapp', BASE_ENV, f);
    const r = await ch.sendCode(payload);
    expect(r.ok).toBe(false);
    expect(r.provider).toBe('twilio-whatsapp');
    expect(r.error).toContain('21211');
    expect(r.error).not.toContain('99999');
  });

  it('status failed na criação também é falha', async () => {
    const f = fakeFetch(201, { sid: 'SM9', status: 'failed', error_code: 63003 });
    const { ch } = channel('whatsapp', BASE_ENV, f);
    expect(await ch.sendCode(payload)).toMatchObject({ ok: false, error: 'twilio failed 63003' });
  });

  it('rede caída / tempo esgotado: ok:false, nunca lança', async () => {
    const boom = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const ch = createTwilioChannel({ transport: 'whatsapp', env: () => BASE_ENV, fetch: boom });
    expect(await ch.sendCode(payload)).toEqual({
      ok: false,
      provider: 'twilio-whatsapp',
      error: 'twilio: falha de rede',
    });

    const slow = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_, reject) =>
          init!.signal!.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          )
        )
    ) as unknown as typeof fetch;
    const ch2 = createTwilioChannel({
      transport: 'whatsapp',
      env: () => BASE_ENV,
      fetch: slow,
      timeoutMs: 5,
    });
    expect((await ch2.sendCode(payload)).error).toBe('twilio: tempo esgotado');
  });

  it('sem credencial: não configurado e não chama a Twilio', async () => {
    const { ch, fn } = channel('whatsapp', { ...BASE_ENV, TWILIO_AUTH_TOKEN: '' });
    expect(ch.isConfigured('code')).toBe(false);
    expect(await ch.sendCode(payload)).toMatchObject({ ok: false, error: 'not_configured' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('isConfigured por capacidade: código pede o modelo de autenticação, aviso pede modelos', () => {
    const semOtp = channel('whatsapp', { ...BASE_ENV, TWILIO_WHATSAPP_OTP_CONTENT_SID: '' }).ch;
    expect(semOtp.isConfigured('code')).toBe(false);
    expect(semOtp.isConfigured('message')).toBe(true);
    const semModelos = channel('whatsapp', { ...BASE_ENV, TWILIO_WHATSAPP_TEMPLATES: '' }).ch;
    expect(semModelos.isConfigured('code')).toBe(true);
    expect(semModelos.isConfigured('message')).toBe(false);
    const semRemetente = channel('whatsapp', { ...BASE_ENV, TWILIO_WHATSAPP_FROM: '' }).ch;
    expect(semRemetente.isConfigured('code')).toBe(false);
  });
});

describe('twilio-whatsapp: modo Sandbox (código como texto)', () => {
  const SANDBOX = {
    TWILIO_ACCOUNT_SID: SID,
    TWILIO_AUTH_TOKEN: 'token-teste',
    TWILIO_WHATSAPP_FROM: '+14155238886',
    TWILIO_WHATSAPP_OTP_AS_TEXT: '1',
    NODE_ENV: 'development',
  };

  it('fora de produção: manda o código como texto, sem precisar de modelo', async () => {
    const { ch, calls } = channel('whatsapp', SANDBOX);
    expect(ch.isConfigured('code')).toBe(true);
    expect(await ch.sendCode(payload)).toMatchObject({ ok: true, provider: 'twilio-whatsapp' });
    const { form } = calls[0];
    expect(form.get('To')).toBe('whatsapp:+5565999998888');
    expect(form.get('From')).toBe('whatsapp:+14155238886');
    expect(form.get('Body')).toBe(
      'Seu código de acesso é 482913. Vale 5 min. Não passe para ninguém.'
    );
    expect(form.has('ContentSid')).toBe(false);
  });

  it('ligado mesmo com modelo configurado: o texto vence (é o que o Sandbox aceita)', async () => {
    const { ch, calls } = channel('whatsapp', {
      ...SANDBOX,
      TWILIO_WHATSAPP_OTP_CONTENT_SID: 'HX_auth',
    });
    await ch.sendCode(payload);
    expect(calls[0].form.has('ContentSid')).toBe(false);
    expect(calls[0].form.get('Body')).toContain('482913');
  });

  it('em produção é ignorado: sem modelo o canal fica desligado; com modelo, vai o modelo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const semModelo = channel('whatsapp', { ...SANDBOX, NODE_ENV: 'production' });
    expect(semModelo.ch.isConfigured('code')).toBe(false);
    expect(await semModelo.ch.sendCode(payload)).toMatchObject({
      ok: false,
      error: 'not_configured',
    });
    expect(semModelo.fn).not.toHaveBeenCalled();

    const comModelo = channel('whatsapp', {
      ...SANDBOX,
      NODE_ENV: 'production',
      TWILIO_WHATSAPP_OTP_CONTENT_SID: 'HX_auth',
    });
    await comModelo.ch.sendCode(payload);
    expect(comModelo.calls[0].form.get('ContentSid')).toBe('HX_auth');
    expect(comModelo.calls[0].form.has('Body')).toBe(false);
  });

  it('desligado (padrão): exige o modelo, como antes', () => {
    const { ch } = channel('whatsapp', { ...SANDBOX, TWILIO_WHATSAPP_OTP_AS_TEXT: '' });
    expect(ch.isConfigured('code')).toBe(false);
  });
});

describe('twilio-whatsapp: avisos', () => {
  it('modelo: nome do nosso lado → ContentSid, params → {{1}}, {{2}}', async () => {
    const { ch, calls } = channel('whatsapp');
    const r = await ch.sendMessage({
      to: '5565999998888',
      message: { kind: 'template', name: 'aviso_pago', params: ['Ana', 'Limpeza de split'] },
    });
    expect(r).toEqual({ ok: true, channel: 'twilio-whatsapp', status: 201, messageId: 'SM123' });
    expect(calls[0].form.get('ContentSid')).toBe('HX_pago');
    expect(JSON.parse(calls[0].form.get('ContentVariables')!)).toEqual({
      '1': 'Ana',
      '2': 'Limpeza de split',
    });
  });

  it('modelo sem ContentSid na config: falha clara, sem chamada', async () => {
    const { ch, fn } = channel('whatsapp');
    const r = await ch.sendMessage({
      to: '5565999998888',
      message: { kind: 'template', name: 'nao_existe' },
    });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('nao_existe');
    expect(fn).not.toHaveBeenCalled();
  });

  it('texto livre sem janela garantida: recusa na hora com outsideWindow', async () => {
    const { ch, fn } = channel('whatsapp');
    const r = await ch.sendMessage({ to: '5565999998888', message: { kind: 'text', text: 'oi' } });
    expect(r).toMatchObject({ ok: false, outsideWindow: true, status: 422 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('texto livre dentro da janela: vai como Body', async () => {
    const { ch, calls } = channel('whatsapp');
    const r = await ch.sendMessage({
      to: '5565999998888',
      message: { kind: 'text', text: 'oi' },
      insideWindow: true,
    });
    expect(r.ok).toBe(true);
    expect(calls[0].form.get('Body')).toBe('oi');
  });

  it('63016 da Twilio marca outsideWindow; 429/5xx marcam retryable', async () => {
    const fora = channel('whatsapp', BASE_ENV, fakeFetch(400, { code: 63016, message: 'x' })).ch;
    expect(
      await fora.sendMessage({
        to: '5565999998888',
        message: { kind: 'text', text: 'oi' },
        insideWindow: true,
      })
    ).toMatchObject({ ok: false, outsideWindow: true });
    const cheia = channel('whatsapp', BASE_ENV, fakeFetch(503, {})).ch;
    expect(
      await cheia.sendMessage({
        to: '5565999998888',
        message: { kind: 'template', name: 'aviso_pago' },
      })
    ).toMatchObject({ ok: false, retryable: true, status: 503 });
  });

  it('TWILIO_WHATSAPP_TEMPLATES inválido = sem modelos (não quebra)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { ch } = channel('whatsapp', { ...BASE_ENV, TWILIO_WHATSAPP_TEMPLATES: '{nao json' });
    expect(ch.isConfigured('message')).toBe(false);
  });
});

describe('twilio-sms', () => {
  it('código vai como texto, sem prefixo whatsapp:', async () => {
    const { ch, calls } = channel('sms');
    const r = await ch.sendCode(payload);
    expect(r).toMatchObject({ ok: true, provider: 'twilio-sms' });
    expect(calls[0].form.get('To')).toBe('+5565999998888');
    expect(calls[0].form.get('From')).toBe('+15550002222');
    expect(calls[0].form.get('Body')).toBe(
      'Seu código de acesso é 482913. Vale 5 min. Não passe para ninguém.'
    );
  });

  it('texto do SMS vem da env quando definido', async () => {
    const { ch, calls } = channel('sms', {
      ...BASE_ENV,
      TWILIO_SMS_OTP_TEXT: 'Alô: {code} ({minutes} min)',
    });
    await ch.sendCode(payload);
    expect(calls[0].form.get('Body')).toBe('Alô: 482913 (5 min)');
  });

  it('sem remetente de SMS fica desligado (não reaproveita o do WhatsApp)', () => {
    const { ch } = channel('sms', { ...BASE_ENV, TWILIO_SMS_FROM: '' });
    expect(ch.isConfigured('code')).toBe(false);
  });

  it('SMS não manda modelo', async () => {
    const { ch, fn } = channel('sms');
    const r = await ch.sendMessage({
      to: '5565999998888',
      message: { kind: 'template', name: 'aviso_pago' },
    });
    expect(r.ok).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });
});
