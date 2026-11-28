import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPhoneLoginEnabled, resolveOtpChain, sendOtp } from '../otp/registry';
import type { OtpPayload } from '../otp/types';
import {
  registerPhoneChannel,
  resolvePhoneChannels,
  sendMessageWithFallback,
} from './registry';
import type { ChannelSendResult, PhoneChannel } from './types';

const TWILIO_OK = {
  TWILIO_ACCOUNT_SID: 'AC_teste',
  TWILIO_AUTH_TOKEN: 'token',
  TWILIO_WHATSAPP_FROM: '+15550001111',
  TWILIO_WHATSAPP_OTP_CONTENT_SID: 'HX_auth',
};
const TWILIO_KEYS = [
  ...Object.keys(TWILIO_OK),
  'TWILIO_WHATSAPP_MESSAGING_SERVICE_SID',
  'TWILIO_WHATSAPP_TEMPLATES',
  'TWILIO_SMS_FROM',
  'TWILIO_SMS_MESSAGING_SERVICE_SID',
];

function semTwilio() {
  for (const k of TWILIO_KEYS) vi.stubEnv(k, '');
}
function comTwilio() {
  semTwilio();
  for (const [k, v] of Object.entries(TWILIO_OK)) vi.stubEnv(k, v);
}

const payload: OtpPayload = {
  phone: '+5565999998888',
  code: '123456',
  expiresInSec: 300,
  purpose: 'login',
  locale: 'pt-BR',
  requestId: 'r',
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('otp.providers com os canais embutidos (troca só pela config + env)', () => {
  const cfg = { providers: ['twilio-whatsapp', 'twilio-sms', 'log'] };

  it('sem variáveis da Twilio: dev cai no log, produção fica sem celular', () => {
    semTwilio();
    expect(resolveOtpChain(cfg, false).map((p) => p.name)).toEqual(['log']);
    expect(resolveOtpChain(cfg, true)).toEqual([]);
  });

  it('com as variáveis: Twilio WhatsApp primeiro, e habilita em produção', () => {
    comTwilio();
    expect(resolveOtpChain(cfg, false).map((p) => p.name)).toEqual(['twilio-whatsapp', 'log']);
    expect(resolveOtpChain(cfg, true).map((p) => p.name)).toEqual(['twilio-whatsapp']);
  });

  it('SMS entra na cadeia só com remetente de SMS', () => {
    comTwilio();
    vi.stubEnv('TWILIO_SMS_FROM', '+15550002222');
    expect(resolveOtpChain(cfg, true).map((p) => p.name)).toEqual([
      'twilio-whatsapp',
      'twilio-sms',
    ]);
  });

  it('isPhoneLoginEnabled segue a env (botão do celular some sem credencial em produção)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    semTwilio();
    expect(isPhoneLoginEnabled({ providers: ['twilio-whatsapp', 'log'] })).toBe(false);
    comTwilio();
    expect(isPhoneLoginEnabled({ providers: ['twilio-whatsapp', 'log'] })).toBe(true);
  });

  it('fallback: Twilio falha → próximo da cadeia entrega', async () => {
    comTwilio();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ code: 20003, message: 'Authenticate' }), { status: 401 })
    );
    const chain = resolveOtpChain(cfg, false);
    await expect(sendOtp(chain, payload)).resolves.toEqual({ ok: true, provider: 'log' });
    expect(console.warn).toHaveBeenCalledWith(
      '[auth.otp] provider_failed',
      expect.objectContaining({ provider: 'twilio-whatsapp' })
    );
  });

  it('canal registrado pelo projeto (ex.: API própria) vira provedor de OTP pelo nome', async () => {
    const send = vi.fn(async () => ({ ok: true, provider: 'propria-whatsapp' }));
    registerPhoneChannel({
      name: 'propria-whatsapp',
      isConfigured: () => true,
      sendCode: send,
      sendMessage: async () => ({ ok: true, channel: 'propria-whatsapp' }),
    });
    const chain = resolveOtpChain({ providers: ['propria-whatsapp'] }, true);
    expect(chain.map((p) => p.name)).toEqual(['propria-whatsapp']);
    await sendOtp(chain, payload);
    expect(send).toHaveBeenCalledWith(payload);
  });
});

describe('resolvePhoneChannels / sendMessageWithFallback', () => {
  function fake(name: string, r: Omit<ChannelSendResult, 'channel'>, configured = true) {
    const ch: PhoneChannel = {
      name,
      isConfigured: () => configured,
      sendCode: async () => ({ ok: true, provider: name }),
      sendMessage: vi.fn(async () => ({ ...r, channel: name })),
    };
    registerPhoneChannel(ch);
    return ch;
  }

  it('tira desconhecido, sem credencial e devOnly em produção', () => {
    fake('a-test', { ok: true });
    fake('b-test', { ok: true }, false);
    expect(
      resolvePhoneChannels(['a-test', 'b-test', 'nao-existe', 'log'], 'message', true).map(
        (c) => c.name
      )
    ).toEqual(['a-test']);
  });

  it('cai no próximo quando um falha; para no outsideWindow', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = fake('falha-test', { ok: false, error: 'x' });
    const b = fake('fora-test', { ok: false, outsideWindow: true });
    const c = fake('ok-test', { ok: true });
    const input = { to: '+5565999998888', message: { kind: 'text' as const, text: 'oi' } };
    expect(await sendMessageWithFallback([a, c], input)).toEqual({ ok: true, channel: 'ok-test' });
    expect(await sendMessageWithFallback([b, c], input)).toMatchObject({
      ok: false,
      outsideWindow: true,
    });
    expect(c.sendMessage).toHaveBeenCalledTimes(1);
    expect(await sendMessageWithFallback([], input)).toMatchObject({ ok: false, error: 'no_channel' });
  });
});
