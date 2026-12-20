import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { OtpPayload } from '../otp/types';
import { createTwilioChannel } from './twilio';
import { memoryAddressBook, outraFormaBr, twilioSignatureOk } from './whatsapp-endereco';

const COM9 = '+5565999998888';
const SEM9 = '+556599998888';

const ENV = {
  TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
  TWILIO_AUTH_TOKEN: 'token-teste',
  TWILIO_WHATSAPP_FROM: '+15550001111',
  TWILIO_WHATSAPP_OTP_CONTENT_SID: 'HX_auth',
  TWILIO_WHATSAPP_TEMPLATES: JSON.stringify({ aviso_pago: 'HX_pago' }),
  TWILIO_SMS_FROM: '+15550002222',
};

const payload: OtpPayload = {
  phone: COM9,
  code: '482913',
  expiresInSec: 300,
  purpose: 'login',
  locale: 'pt-BR',
  requestId: 'r1',
};

type Resposta = { status: number; body: unknown };

/** fetch falso que responde na ordem dada e guarda para quem cada envio foi. */
function fakeFetch(respostas: Resposta[]) {
  const destinos: string[] = [];
  const forms: URLSearchParams[] = [];
  let i = 0;
  const fn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const form = new URLSearchParams(String(init!.body));
    forms.push(form);
    destinos.push(form.get('To')!.replace('whatsapp:', ''));
    const r = respostas[Math.min(i++, respostas.length - 1)];
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return { fn: fn as unknown as typeof fetch, destinos, forms };
}

const ok = (sid: string): Resposta => ({ status: 201, body: { sid, status: 'queued' } });
const naoAchou: Resposta = { status: 400, body: { code: 63003, message: 'Channel not found' } };

function canal(respostas: Resposta[], env: Record<string, string> = ENV) {
  const f = fakeFetch(respostas);
  const book = memoryAddressBook();
  const ch = createTwilioChannel({
    transport: 'whatsapp',
    env: () => env,
    fetch: f.fn,
    addressBook: book,
  });
  return { ch, book, ...f };
}

describe('outraFormaBr', () => {
  it.each([
    [COM9, SEM9],
    [SEM9, COM9],
    ['+556532221234', null], // fixo (começa com 3): não tem forma com 9
    ['+15550001111', null],
    ['+55659999988881', null],
  ])('%s → %s', (e164, out) => expect(outraFormaBr(e164)).toBe(out));
});

describe('twilio-whatsapp: com ou sem o 9', () => {
  it('entregou de primeira: um envio só, como foi digitado', async () => {
    const { ch, destinos } = canal([ok('SM1')]);
    const r = await ch.sendCode(payload);
    expect(r.ok).toBe(true);
    expect(destinos).toEqual([COM9]);
  });

  it('recusa na hora por destinatário: tenta a outra forma e para aí', async () => {
    const { ch, destinos } = canal([naoAchou, ok('SM2')]);
    const r = await ch.sendCode(payload);
    expect(r).toMatchObject({ ok: true, messageId: 'SM2' });
    expect(destinos).toEqual([COM9, SEM9]);
  });

  it('recusa por outro motivo (modelo, janela): não troca o número', async () => {
    const { ch, destinos } = canal([
      { status: 400, body: { code: 63016, message: 'outside window' } },
    ]);
    const r = await ch.sendCode(payload);
    expect(r.ok).toBe(false);
    expect(destinos).toEqual([COM9]);
  });

  it('as duas formas recusadas: só duas tentativas', async () => {
    const { ch, destinos } = canal([naoAchou, naoAchou, ok('SM9')]);
    const r = await ch.sendCode(payload);
    expect(r.ok).toBe(false);
    expect(destinos).toEqual([COM9, SEM9]);
  });

  it('usa primeiro a forma que já foi entregue antes', async () => {
    const { ch, book, destinos } = canal([ok('SM3')]);
    await book.remember(COM9, SEM9);
    await ch.sendCode(payload);
    expect(destinos).toEqual([SEM9]);
  });

  it('vale também para os avisos (modelo)', async () => {
    const { ch, destinos } = canal([naoAchou, ok('SM4')]);
    const r = await ch.sendMessage({
      to: COM9,
      message: { kind: 'template', name: 'aviso_pago', params: ['#12'] },
    });
    expect(r.ok).toBe(true);
    expect(destinos).toEqual([COM9, SEM9]);
  });

  it('SMS não troca o número', async () => {
    const f = fakeFetch([naoAchou]);
    const sms = createTwilioChannel({ transport: 'sms', env: () => ENV, fetch: f.fn });
    await sms.sendCode(payload);
    expect(f.destinos).toEqual([COM9]);
  });
});

describe('twilio-whatsapp: aviso de status (StatusCallback)', () => {
  const ENV_CB = { ...ENV, TWILIO_STATUS_CALLBACK_URL: 'https://alo.test/api/twilio/status' };

  it('sem a URL: não pede aviso nem guarda nada', async () => {
    const { ch, forms } = canal([ok('SM1')]);
    await ch.sendCode(payload);
    expect(forms[0].get('StatusCallback')).toBeNull();
    expect(await ch.handleStatus({ MessageSid: 'SM1', MessageStatus: 'delivered' })).toBe(
      'ignorado'
    );
  });

  it('pede o aviso na URL configurada', async () => {
    const { ch, forms } = canal([ok('SM1')], ENV_CB);
    await ch.sendCode(payload);
    expect(forms[0].get('StatusCallback')).toBe(ENV_CB.TWILIO_STATUS_CALLBACK_URL);
  });

  it('entregue: lembra a forma para a próxima vez', async () => {
    const { ch, book } = canal([naoAchou, ok('SM2')], ENV_CB);
    await ch.sendCode(payload);
    expect(await ch.handleStatus({ MessageSid: 'SM2', MessageStatus: 'delivered' })).toBe(
      'lembrado'
    );
    expect(await book.get(COM9)).toBe(SEM9);
  });

  it('falhou depois por destinatário: reenvia o MESMO código na outra forma', async () => {
    const { ch, destinos, forms } = canal([ok('SM1'), ok('SM5')], ENV_CB);
    await ch.sendCode(payload);
    const r = await ch.handleStatus({
      MessageSid: 'SM1',
      MessageStatus: 'undelivered',
      ErrorCode: '63003',
    });
    expect(r).toBe('reenviado');
    expect(destinos).toEqual([COM9, SEM9]);
    expect(forms[1].get('ContentVariables')).toBe(JSON.stringify({ '1': '482913' }));
    // A segunda forma entregue: fica lembrada.
    expect(await ch.handleStatus({ MessageSid: 'SM5', MessageStatus: 'read' })).toBe('lembrado');
  });

  it('não reenvia por erro que não é de destinatário, nem duas vezes', async () => {
    const { ch, destinos } = canal([naoAchou, ok('SM2')], ENV_CB);
    await ch.sendCode(payload);
    // As duas formas já foram tentadas: a falha da segunda não gera terceira tentativa.
    expect(
      await ch.handleStatus({ MessageSid: 'SM2', MessageStatus: 'failed', ErrorCode: '63003' })
    ).toBe('falhou');
    expect(destinos).toEqual([COM9, SEM9]);
  });

  it('status intermediário só espera', async () => {
    const { ch } = canal([ok('SM1')], ENV_CB);
    await ch.sendCode(payload);
    expect(await ch.handleStatus({ MessageSid: 'SM1', MessageStatus: 'sent' })).toBe('aguardando');
  });
});

describe('twilioSignatureOk', () => {
  const url = 'https://alo.test/api/twilio/status';
  const params = { MessageSid: 'SM1', MessageStatus: 'delivered' };
  const assinar = (token: string) =>
    createHmac('sha1', token)
      .update(url + 'MessageSidSM1MessageStatusdelivered')
      .digest('base64');

  it('aceita a assinatura certa', () => {
    expect(twilioSignatureOk('tk', url, params, assinar('tk'))).toBe(true);
  });
  it('recusa token errado, assinatura ausente ou URL diferente', () => {
    expect(twilioSignatureOk('tk', url, params, assinar('outro'))).toBe(false);
    expect(twilioSignatureOk('tk', url, params, null)).toBe(false);
    expect(twilioSignatureOk('tk', url + '?x=1', params, assinar('tk'))).toBe(false);
  });
});
