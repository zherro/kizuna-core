import type { OtpPayload, OtpSendResult } from '../otp/types';
import type { ChannelMessageInput, ChannelSendResult, PhoneChannel } from './types';

/**
 * Canal de desenvolvimento: só imprime o que um motor real receberia. `devOnly` — em produção ele
 * sai da cadeia, então só `["log"]` em produção = celular desligado.
 */
export const logChannel: PhoneChannel = {
  name: 'log',
  devOnly: true,
  isConfigured: () => true,
  async sendCode(payload: OtpPayload): Promise<OtpSendResult> {
    console.info('[auth.otp] log_provider', JSON.stringify(payload));
    return { ok: true, provider: 'log' };
  },
  async sendMessage(input: ChannelMessageInput): Promise<ChannelSendResult> {
    console.info('[channel] log_message', JSON.stringify(input));
    return { ok: true, channel: 'log' };
  },
};
