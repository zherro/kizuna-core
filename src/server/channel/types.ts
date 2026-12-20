import type { OtpPayload, OtpSendResult } from '../otp/types';

/**
 * Porta única de "falar com um celular": mandar o código de acesso e mandar uma mensagem (aviso).
 * Cada motor (log, Twilio WhatsApp, Twilio SMS, a API própria de WhatsApp no futuro) é UMA
 * implementação disto, registrada por nome em `channel/registry.ts`. Quem usa (rotas de OTP,
 * avisos do projeto) só conhece o nome que está na config — nunca o motor.
 *
 * Contrato para plugar um motor novo: ver `docs/servicos/canais-celular.md`.
 */

/**
 * Mensagem iniciada pela empresa. No WhatsApp, fora da janela de 24 h só `template` (modelo
 * aprovado na Meta) é entregue; `text` só vale dentro da janela.
 */
export type ChannelMessage =
  | { kind: 'text'; text: string }
  | {
      kind: 'template';
      /** Nome do modelo do NOSSO lado (o motor traduz para o id dele, ex.: ContentSid da Twilio). */
      name: string;
      /** Variáveis na ordem {{1}}, {{2}}… */
      params?: string[];
    };

export type ChannelMessageInput = {
  /** E.164, com ou sem `+` (ex.: +5565999998888 ou 5565999998888). */
  to: string;
  message: ChannelMessage;
  /** Chave para o motor não mandar duas vezes (quando ele suporta). */
  idempotencyKey?: string;
  /**
   * true = quem chama SABE que a pessoa falou com a gente nas últimas 24 h (texto livre pode).
   * Ausente/false = janela desconhecida: motor de WhatsApp que não consegue conferir recusa o texto
   * com `outsideWindow: true` e quem chama manda o modelo.
   */
  insideWindow?: boolean;
};

export type ChannelSendResult = {
  ok: boolean;
  /** Nome do canal que respondeu. */
  channel: string;
  /** Id da mensagem no motor (ex.: SM… da Twilio). */
  messageId?: string;
  /** Motivo técnico, sem telefone nem código (vai para log). */
  error?: string;
  /** Status HTTP do motor (0 = rede/tempo esgotado). */
  status?: number;
  /** Texto livre recusado por estar fora (ou sem saber) da janela de 24 h: mande um modelo. */
  outsideWindow?: boolean;
  /** Falha passageira (429, 5xx, rede): vale tentar de novo mais tarde. */
  retryable?: boolean;
  /** Código de erro do motor (ex.: 63003 da Twilio), quando ele informa. */
  errorCode?: number;
};

/** O que se pede ao canal: `code` = código de acesso (OTP); `message` = aviso/mensagem. */
export type ChannelCapability = 'code' | 'message';

export interface PhoneChannel {
  /** Nome usado na config (`otp.providers`, lista de canais de aviso do projeto). */
  name: string;
  /** true só para adaptadores de desenvolvimento — ignorados em produção. */
  devOnly?: boolean;
  /**
   * As variáveis de ambiente que este canal precisa para `capability` estão preenchidas? Lido a
   * cada chamada (nada em cache): canal sem credencial simplesmente sai da cadeia.
   */
  isConfigured(capability: ChannelCapability): boolean;
  /** Código de acesso. No WhatsApp = modelo de AUTENTICAÇÃO (botão "copiar código"). */
  sendCode(payload: OtpPayload): Promise<OtpSendResult>;
  /** Aviso/mensagem. Nunca lança: erro vira `{ ok: false, error }`. */
  sendMessage(input: ChannelMessageInput): Promise<ChannelSendResult>;
}
