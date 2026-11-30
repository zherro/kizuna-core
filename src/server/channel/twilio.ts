import type { OtpPayload, OtpSendResult } from '../otp/types';
import type {
  ChannelCapability,
  ChannelMessageInput,
  ChannelSendResult,
  PhoneChannel,
} from './types';
import {
  ERROS_DESTINATARIO,
  memoryAddressBook,
  outraFormaBr,
  type WhatsAppAddressBook,
} from './whatsapp-endereco';

/**
 * Motor Twilio (WhatsApp e SMS) da porta `PhoneChannel`, pela Messages API
 * (`POST /2010-04-01/Accounts/{sid}/Messages.json`). Sem SDK (só `fetch`, injetável nos testes).
 *
 * Por que Messages API + modelo de autenticação, e não Twilio Verify: o core já gera o código,
 * guarda só o HMAC, controla validade/tentativas/teto diário e amarra o código ao propósito
 * (`sql/0114`, `0121`). Com o Verify o código passaria a morar na Twilio (a conferência viraria
 * uma chamada à Twilio, a porta ganharia um `check`, e a API própria de WhatsApp teria de imitar
 * o Verify para substituí-lo), além de o Verify cobrar por verificação em cima da mensagem. Aqui o
 * motor só ENTREGA — trocar de motor não mexe na segurança. Detalhes em
 * `docs/servicos/canais-celular.md`.
 *
 * Credenciais e ids só por variável de ambiente (`TWILIO_ENV`), lidas a cada chamada.
 */

export const TWILIO_ENV = {
  accountSid: 'TWILIO_ACCOUNT_SID',
  authToken: 'TWILIO_AUTH_TOKEN',
  /** Remetente WhatsApp: número E.164 (`+5565…`, com ou sem `whatsapp:`)… */
  whatsappFrom: 'TWILIO_WHATSAPP_FROM',
  /** …ou um Messaging Service (MG…) que tenha o remetente WhatsApp. */
  whatsappService: 'TWILIO_WHATSAPP_MESSAGING_SERVICE_SID',
  /** ContentSid (HX…) do modelo de AUTENTICAÇÃO aprovado (variável {{1}} = código). */
  whatsappOtpContentSid: 'TWILIO_WHATSAPP_OTP_CONTENT_SID',
  /** JSON `{"<nome do modelo>":"HX…"}` dos modelos de aviso (categoria UTILITY). */
  whatsappTemplates: 'TWILIO_WHATSAPP_TEMPLATES',
  /** Remetente SMS (E.164) ou Messaging Service de SMS. Sem eles o SMS fica desligado. */
  smsFrom: 'TWILIO_SMS_FROM',
  smsService: 'TWILIO_SMS_MESSAGING_SERVICE_SID',
  /** Texto do SMS do código (e do modo texto do WhatsApp). `{code}` e `{minutes}` são trocados. */
  smsOtpText: 'TWILIO_SMS_OTP_TEXT',
  /**
   * `1`/`true` = SÓ FORA DE PRODUÇÃO: o código vai pelo WhatsApp como texto simples, sem modelo
   * (para o Sandbox da Twilio, que não usa o nosso modelo de autenticação). Ignorado em produção.
   */
  whatsappOtpAsText: 'TWILIO_WHATSAPP_OTP_AS_TEXT',
  /**
   * URL pública da rota que recebe o status de entrega da Twilio (ex.:
   * `https://alo.app/api/twilio/status`). Com ela o canal fica sabendo se o WhatsApp entregou: se
   * não achou o destinatário, manda de novo na outra forma do número (com/sem o 9) e lembra a forma
   * que deu certo. Sem ela, só a recusa na hora tem nova tentativa.
   */
  statusCallbackUrl: 'TWILIO_STATUS_CALLBACK_URL',
} as const;

export const TWILIO_SMS_OTP_TEXT_DEFAULT =
  'Seu código de acesso é {code}. Vale {minutes} min. Não passe para ninguém.';

/** Erro da Twilio para texto livre no WhatsApp fora da janela de 24 h. */
const TWILIO_OUTSIDE_WINDOW = 63016;
const TIMEOUT_DEFAULT_MS = 8000;
const API_BASE = 'https://api.twilio.com/2010-04-01';

type Env = Record<string, string | undefined>;
export type TwilioTransport = 'whatsapp' | 'sms';

export type TwilioChannelOptions = {
  transport: TwilioTransport;
  /** Padrão: `twilio-whatsapp` / `twilio-sms`. */
  name?: string;
  /** Onde lembrar a forma do número (com/sem o 9) que o WhatsApp entregou. Padrão: memória. */
  addressBook?: WhatsAppAddressBook;
  env?: () => Env;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

type Sender = { from: string } | { service: string };

type Settings = {
  sid: string;
  token: string;
  sender: Sender | null;
  otpContentSid: string;
  /** Modo Sandbox: código como texto (só fora de produção). */
  otpAsText: boolean;
  templates: Record<string, string>;
  smsText: string;
  statusCallback: string;
};

const val = (env: Env, key: string) => (env[key] ?? '').trim();

function parseTemplates(raw: string): Record<string, string> {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return Object.fromEntries(
      Object.entries(data as Record<string, unknown>).filter(
        (e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''
      )
    );
  } catch {
    console.warn(`[channel.twilio] ${TWILIO_ENV.whatsappTemplates} não é um JSON válido`);
    return {};
  }
}

let warnedAsTextInProduction = false;

/** `TWILIO_WHATSAPP_OTP_AS_TEXT` ligado e fora de produção. Em produção avisa uma vez e ignora. */
function otpAsText(env: Env): boolean {
  if (!/^(1|true|sim|yes)$/i.test(val(env, TWILIO_ENV.whatsappOtpAsText))) return false;
  if (val(env, 'NODE_ENV') !== 'production') return true;
  if (!warnedAsTextInProduction) {
    warnedAsTextInProduction = true;
    console.warn(
      `[channel.twilio] ${TWILIO_ENV.whatsappOtpAsText} é só para dev/Sandbox: ignorado em produção`
    );
  }
  return false;
}

function readSettings(env: Env, transport: TwilioTransport): Settings {
  const from = val(env, transport === 'whatsapp' ? TWILIO_ENV.whatsappFrom : TWILIO_ENV.smsFrom);
  const service = val(
    env,
    transport === 'whatsapp' ? TWILIO_ENV.whatsappService : TWILIO_ENV.smsService
  );
  return {
    sid: val(env, TWILIO_ENV.accountSid),
    token: val(env, TWILIO_ENV.authToken),
    sender: service ? { service } : from ? { from } : null,
    otpContentSid: val(env, TWILIO_ENV.whatsappOtpContentSid),
    otpAsText: transport === 'whatsapp' && otpAsText(env),
    templates:
      transport === 'whatsapp' ? parseTemplates(val(env, TWILIO_ENV.whatsappTemplates)) : {},
    smsText: val(env, TWILIO_ENV.smsOtpText) || TWILIO_SMS_OTP_TEXT_DEFAULT,
    statusCallback: val(env, TWILIO_ENV.statusCallbackUrl),
  };
}

/** `+5565…`, `5565…`, `whatsapp:+5565…` → `+5565…` (null se não sobrar número). */
export function toE164(raw: string): string | null {
  const digits = String(raw ?? '')
    .replace(/^whatsapp:/i, '')
    .replace(/\D+/g, '');
  return digits.length >= 10 && digits.length <= 15 ? `+${digits}` : null;
}

/** Tira números de telefone da mensagem de erro da Twilio antes de ir para o log. */
function sanitize(message: string): string {
  return message.replace(/\+?\d[\d\s().-]{7,}\d/g, '***').slice(0, 300);
}

type Pendente = {
  /** Número como a pessoa digitou (chave do caderno de endereços). */
  phone: string;
  /** Forma para onde esta mensagem foi. */
  endereco: string;
  tentadas: string[];
  enviar: (to: string) => Promise<ChannelSendResult>;
  expira: number;
};

/** O que `handleStatus` fez com o aviso de status da Twilio. */
export type TwilioStatusResult = 'ignorado' | 'aguardando' | 'lembrado' | 'reenviado' | 'falhou';

export type TwilioChannel = PhoneChannel & {
  /** Recebe os parâmetros do StatusCallback da Twilio (com a assinatura já conferida). */
  handleStatus(params: Record<string, string>): Promise<TwilioStatusResult>;
};

const PENDENTES_MAX = 5000;
/** Por quanto tempo um aviso ainda vale ser reenviado na outra forma do número. */
const AVISO_VALIDADE_SEC = 30 * 60;

export function createTwilioChannel(options: TwilioChannelOptions): TwilioChannel {
  const { transport } = options;
  const name = options.name ?? `twilio-${transport}`;
  const getEnv = options.env ?? (() => process.env as Env);
  const timeoutMs = options.timeoutMs ?? TIMEOUT_DEFAULT_MS;
  const wa = transport === 'whatsapp';
  const address = (e164: string) => (wa ? `whatsapp:${e164}` : e164);

  function configured(s: Settings, capability: ChannelCapability): boolean {
    if (!s.sid || !s.token || !s.sender) return false;
    if (!wa) return true;
    return capability === 'code'
      ? !!s.otpContentSid || s.otpAsText
      : Object.keys(s.templates).length > 0;
  }

  async function post(
    s: Settings,
    to: string,
    content: Record<string, string>,
    extra: Record<string, string> = {}
  ): Promise<ChannelSendResult> {
    const sender = s.sender!;
    const form = new URLSearchParams({ To: address(to), ...content, ...extra });
    if (wa && s.statusCallback) form.set('StatusCallback', s.statusCallback);
    if ('service' in sender) form.set('MessagingServiceSid', sender.service);
    else form.set('From', address(toE164(sender.from) ?? sender.from));

    const doFetch = options.fetch ?? fetch;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await doFetch(`${API_BASE}/Accounts/${encodeURIComponent(s.sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${s.sid}:${s.token}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: ctrl.signal,
        cache: 'no-store',
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        const code = Number(data?.code) || undefined;
        const msg = typeof data?.message === 'string' ? sanitize(data.message) : '';
        return {
          ok: false,
          channel: name,
          status: res.status,
          error: `twilio ${res.status}${code ? ` ${code}` : ''}${msg ? `: ${msg}` : ''}`,
          retryable: res.status === 429 || res.status >= 500,
          ...(code ? { errorCode: code } : {}),
          ...(code === TWILIO_OUTSIDE_WINDOW ? { outsideWindow: true } : {}),
        };
      }
      const status = String(data?.status ?? '');
      if (status === 'failed' || status === 'undelivered') {
        const code = Number(data?.error_code) || undefined;
        return {
          ok: false,
          channel: name,
          status: res.status,
          error: `twilio ${status}${code ? ` ${code}` : ''}`,
          ...(code ? { errorCode: code } : {}),
          ...(code === TWILIO_OUTSIDE_WINDOW ? { outsideWindow: true } : {}),
        };
      }
      return {
        ok: true,
        channel: name,
        status: res.status,
        ...(typeof data?.sid === 'string' ? { messageId: data.sid } : {}),
      };
    } catch (e) {
      const aborted = (e as Error)?.name === 'AbortError';
      return {
        ok: false,
        channel: name,
        status: 0,
        error: aborted ? 'twilio: tempo esgotado' : 'twilio: falha de rede',
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  const fail = (error: string, extra: Partial<ChannelSendResult> = {}): ChannelSendResult => ({
    ok: false,
    channel: name,
    error,
    ...extra,
  });

  const book = options.addressBook ?? memoryAddressBook();
  /**
   * Mensagens esperando o status da Twilio (só com `TWILIO_STATUS_CALLBACK_URL`). Em memória: o
   * aviso tem que voltar para a mesma instância — com várias réplicas, a que não conhece a
   * mensagem responde `ignorado` e só a troca na hora vale.
   */
  const pendentes = new Map<string, Pendente>();

  function guardarPendente(messageId: string, p: Pendente): void {
    const agora = Date.now();
    for (const [k, v] of pendentes) if (v.expira < agora) pendentes.delete(k);
    if (pendentes.size >= PENDENTES_MAX) {
      const maisVelha = pendentes.keys().next().value;
      if (maisVelha !== undefined) pendentes.delete(maisVelha);
    }
    pendentes.set(messageId, p);
  }

  /**
   * WhatsApp: manda na forma que já foi entregue (ou na digitada); se a Twilio recusar na hora
   * por destinatário, tenta a outra forma (com/sem o 9). Com o aviso de status ligado, guarda a
   * mensagem para `handleStatus` fazer a troca se a falha vier depois. SMS passa direto.
   */
  async function enviarComForma(
    s: Settings,
    phone: string,
    enviar: (to: string) => Promise<ChannelSendResult>,
    validadeSec: number
  ): Promise<ChannelSendResult> {
    if (!wa) return enviar(phone);
    const conhecida = await book.get(phone).catch(() => null);
    let endereco = conhecida ?? phone;
    const tentadas = [endereco];
    let r = await enviar(endereco);
    const outra = outraFormaBr(endereco);
    if (!r.ok && outra && r.errorCode && ERROS_DESTINATARIO.has(r.errorCode)) {
      console.warn('[channel.twilio] destinatário recusado; tentando a outra forma do número', {
        errorCode: r.errorCode,
      });
      endereco = outra;
      tentadas.push(outra);
      r = await enviar(outra);
    }
    if (r.ok && r.messageId && s.statusCallback) {
      guardarPendente(r.messageId, {
        phone,
        endereco,
        tentadas,
        enviar,
        expira: Date.now() + Math.max(60, validadeSec) * 1000,
      });
    }
    return r;
  }

  return {
    name,

    async handleStatus(params) {
      const sid = params.MessageSid ?? params.SmsSid ?? '';
      const status = params.MessageStatus ?? params.SmsStatus ?? '';
      const pend = sid ? pendentes.get(sid) : undefined;
      if (!pend || pend.expira < Date.now()) {
        if (pend) pendentes.delete(sid);
        return 'ignorado';
      }
      if (status === 'delivered' || status === 'read') {
        pendentes.delete(sid);
        await book.remember(pend.phone, pend.endereco).catch(() => undefined);
        return 'lembrado';
      }
      if (status !== 'failed' && status !== 'undelivered') return 'aguardando';
      pendentes.delete(sid);
      const outra = outraFormaBr(pend.endereco);
      const code = Number(params.ErrorCode) || 0;
      if (!outra || pend.tentadas.includes(outra) || !ERROS_DESTINATARIO.has(code)) return 'falhou';
      const r = await pend.enviar(outra);
      if (!r.ok) return 'falhou';
      if (r.messageId)
        guardarPendente(r.messageId, {
          ...pend,
          endereco: outra,
          tentadas: [...pend.tentadas, outra],
        });
      return 'reenviado';
    },

    isConfigured(capability) {
      return configured(readSettings(getEnv(), transport), capability);
    },

    async sendCode(payload: OtpPayload): Promise<OtpSendResult> {
      const s = readSettings(getEnv(), transport);
      if (!configured(s, 'code')) return { ok: false, provider: name, error: 'not_configured' };
      const to = toE164(payload.phone);
      if (!to) return { ok: false, provider: name, error: 'invalid_phone' };
      // Validade na fila = validade do código: código que chega depois de vencer só confunde
      // (a Twilio só aplica ValidityPeriod via Messaging Service).
      const extra: Record<string, string> =
        s.sender && 'service' in s.sender
          ? { ValidityPeriod: String(Math.max(1, Math.min(36000, payload.expiresInSec))) }
          : {};
      // WhatsApp de verdade = modelo de autenticação; texto só no SMS e no modo Sandbox (dev).
      const content: Record<string, string> =
        wa && !s.otpAsText
          ? {
              ContentSid: s.otpContentSid,
              ContentVariables: JSON.stringify({ '1': payload.code }),
            }
          : {
              Body: s.smsText
                .replaceAll('{code}', payload.code)
                .replaceAll(
                  '{minutes}',
                  String(Math.max(1, Math.round(payload.expiresInSec / 60)))
                ),
            };
      const r = await enviarComForma(
        s,
        to,
        (addr) => post(s, addr, content, extra),
        payload.expiresInSec
      );
      return {
        ok: r.ok,
        provider: name,
        ...(r.messageId ? { messageId: r.messageId } : {}),
        ...(r.error ? { error: r.error } : {}),
      };
    },

    async sendMessage(input: ChannelMessageInput): Promise<ChannelSendResult> {
      try {
        const s = readSettings(getEnv(), transport);
        if (!s.sid || !s.token || !s.sender) return fail('not_configured');
        const to = toE164(input.to);
        if (!to) return fail('invalid_phone');
        const m = input.message;
        if (m.kind === 'text') {
          // A Twilio não diz na hora se a janela de 24 h está aberta (o 63016 costuma chegar
          // depois, no status). Sem a certeza de quem chama, recusa já e deixa ir o modelo.
          if (wa && !input.insideWindow)
            return fail('texto livre fora da janela de 24 h: use um modelo', {
              status: 422,
              outsideWindow: true,
            });
          return enviarComForma(s, to, (addr) => post(s, addr, { Body: m.text }), AVISO_VALIDADE_SEC);
        }
        if (!wa) return fail('sms não usa modelo');
        const contentSid = s.templates[m.name];
        if (!contentSid)
          return fail(`modelo "${m.name}" sem ContentSid em ${TWILIO_ENV.whatsappTemplates}`);
        const vars = Object.fromEntries((m.params ?? []).map((p, i) => [String(i + 1), p]));
        const corpo = {
          ContentSid: contentSid,
          ...(Object.keys(vars).length ? { ContentVariables: JSON.stringify(vars) } : {}),
        };
        return enviarComForma(s, to, (addr) => post(s, addr, corpo), AVISO_VALIDADE_SEC);
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      }
    },
  };
}

export const twilioWhatsAppChannel = createTwilioChannel({ transport: 'whatsapp' });
export const twilioSmsChannel = createTwilioChannel({ transport: 'sms' });
