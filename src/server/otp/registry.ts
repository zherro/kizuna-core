import { getPhoneChannel } from '../channel/registry';
import { logChannel } from '../channel/log';
import type { PhoneChannel } from '../channel/types';
import type { OtpConfig, OtpPayload, OtpProvider, OtpSendResult } from './types';

/** Adaptador de desenvolvimento: só imprime o JSON que um provedor real receberia. */
export const logOtpProvider: OtpProvider = {
  name: 'log',
  devOnly: true,
  send: (payload: OtpPayload) => logChannel.sendCode(payload),
};

/**
 * Provedores registrados à mão (`registerOtpProvider`, caminho antigo). Os nomes da config são
 * procurados aqui primeiro e depois nos canais de celular (`channel/registry.ts`: `log`,
 * `twilio-whatsapp`, `twilio-sms`, ou um `registerPhoneChannel`).
 */
const REGISTRY = new Map<string, OtpProvider>([[logOtpProvider.name, logOtpProvider]]);

/** Registra um provedor real (chamar uma vez, ex.: no módulo da rota do projeto). */
export function registerOtpProvider(provider: OtpProvider): void {
  REGISTRY.set(provider.name, provider);
}

/** Um canal de celular visto como provedor de OTP (só entra se tiver credencial para código). */
function otpProviderFromChannel(channel: PhoneChannel): OtpProvider {
  return {
    name: channel.name,
    devOnly: channel.devOnly,
    isAvailable: () => channel.isConfigured('code'),
    send: (payload) => channel.sendCode(payload),
  };
}

function lookupOtpProvider(name: string): OtpProvider | undefined {
  const own = REGISTRY.get(name);
  if (own) return own;
  const channel = getPhoneChannel(name);
  return channel ? otpProviderFromChannel(channel) : undefined;
}

function available(p: OtpProvider): boolean {
  try {
    return p.isAvailable ? p.isAvailable() : true;
  } catch {
    return false;
  }
}

export const OTP_DEFAULTS = {
  codeLength: 6,
  ttlSec: 300,
  cooldownSec: 60,
  dailyLimit: 10,
  maxAttempts: 5,
  locale: 'pt-BR',
} as const;

export function resolveOtpConfig(config: OtpConfig | undefined) {
  const clamp = (v: number | undefined, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
  return {
    providers: Array.isArray(config?.providers) ? config!.providers.filter(Boolean) : [],
    codeLength: clamp(config?.codeLength, OTP_DEFAULTS.codeLength, 4, 8),
    ttlSec: clamp(config?.ttlSec, OTP_DEFAULTS.ttlSec, 60, 1800),
    cooldownSec: clamp(config?.cooldownSec, OTP_DEFAULTS.cooldownSec, 0, 3600),
    dailyLimit: clamp(config?.dailyLimit, OTP_DEFAULTS.dailyLimit, 1, 1000),
    maxAttempts: clamp(config?.maxAttempts, OTP_DEFAULTS.maxAttempts, 1, 20),
    locale: config?.locale || OTP_DEFAULTS.locale,
  };
}

/**
 * Provedores utilizáveis, na ordem da config. Nomes desconhecidos são ignorados, e também os sem
 * credencial (`isAvailable` falso: ex. `twilio-whatsapp` sem as variáveis `TWILIO_*`); adaptadores
 * `devOnly` ficam de fora em produção — então só `["log"]` em produção = telefone desligado.
 */
export function resolveOtpChain(
  config: OtpConfig | undefined,
  isProduction = process.env.NODE_ENV === 'production'
): OtpProvider[] {
  if (config?.enabled === false) return [];
  return resolveOtpConfig(config)
    .providers.map(lookupOtpProvider)
    .filter((p): p is OtpProvider => Boolean(p) && !(isProduction && p!.devOnly) && available(p!));
}

export function isPhoneLoginEnabled(config: OtpConfig | undefined): boolean {
  return resolveOtpChain(config).length > 0;
}

/** Tenta cada provedor em ordem até um aceitar (fallback). */
export async function sendOtp(chain: OtpProvider[], payload: OtpPayload): Promise<OtpSendResult> {
  let last: OtpSendResult = { ok: false, provider: 'none', error: 'no_provider' };
  for (const provider of chain) {
    try {
      const result = await provider.send(payload);
      if (result.ok) return result;
      last = result;
    } catch (error) {
      last = {
        ok: false,
        provider: provider.name,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    console.warn('[auth.otp] provider_failed', { provider: last.provider, error: last.error });
  }
  return last;
}
