import { logChannel } from './log';
import { twilioSmsChannel, twilioWhatsAppChannel } from './twilio';
import type {
  ChannelCapability,
  ChannelMessageInput,
  ChannelSendResult,
  PhoneChannel,
} from './types';

/**
 * Canais embutidos, achados pelo nome que está na config — nenhum projeto precisa "registrar"
 * nada para usar o Twilio: basta o nome na lista e as variáveis de ambiente. Canal sem as
 * variáveis sai da cadeia sozinho (`isConfigured`).
 */
const CHANNELS = new Map<string, PhoneChannel>(
  [logChannel, twilioWhatsAppChannel, twilioSmsChannel].map((c) => [c.name, c])
);

/**
 * Registra um motor novo (ex.: a API própria de WhatsApp) ou substitui um embutido pelo mesmo
 * nome. Chamar no carregamento de um módulo que TODAS as rotas que usam o canal importam.
 */
export function registerPhoneChannel(channel: PhoneChannel): void {
  CHANNELS.set(channel.name, channel);
}

export function getPhoneChannel(name: string): PhoneChannel | undefined {
  return CHANNELS.get(name);
}

/**
 * Canais utilizáveis para `capability`, na ordem dada. Some quem: não existe, não está
 * configurado, ou é `devOnly` em produção.
 */
export function resolvePhoneChannels(
  names: readonly string[] | undefined,
  capability: ChannelCapability,
  isProduction = process.env.NODE_ENV === 'production'
): PhoneChannel[] {
  return (names ?? [])
    .map((n) => CHANNELS.get(n))
    .filter(
      (c): c is PhoneChannel =>
        !!c && !(isProduction && c.devOnly) && safeConfigured(c, capability)
    );
}

function safeConfigured(c: PhoneChannel, capability: ChannelCapability): boolean {
  try {
    return c.isConfigured(capability);
  } catch {
    return false;
  }
}

/**
 * Tenta cada canal em ordem até um entregar. Para no primeiro `outsideWindow` (o problema é o
 * texto livre, não o canal: quem chama troca por um modelo). Nunca lança.
 */
export async function sendMessageWithFallback(
  chain: readonly PhoneChannel[],
  input: ChannelMessageInput
): Promise<ChannelSendResult> {
  let last: ChannelSendResult = { ok: false, channel: 'none', error: 'no_channel' };
  for (const channel of chain) {
    try {
      last = await channel.sendMessage(input);
    } catch (e) {
      last = { ok: false, channel: channel.name, error: e instanceof Error ? e.message : String(e) };
    }
    if (last.ok || last.outsideWindow) return last;
    console.warn('[channel] send_failed', { channel: last.channel, error: last.error });
  }
  return last;
}
