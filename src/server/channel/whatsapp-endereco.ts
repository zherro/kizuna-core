import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Celular brasileiro no WhatsApp: com ou sem o 9.
 *
 * Contas de WhatsApp criadas antes do nono dígito (2012–2016) muitas vezes continuam registradas
 * SEM o 9 (`+55 65 8xxx-xxxx`); as novas, com. A pessoa digita com o 9 e não sabe como a conta
 * dela está. A Meta costuma acertar isso num remetente aprovado, mas não é garantido (e o Sandbox
 * da Twilio não acerta nunca). Por isso o canal manda primeiro na forma que já deu certo (ou como
 * foi digitado) e, se a Twilio disser que não achou o destinatário, tenta a OUTRA forma — nunca as
 * duas ao mesmo tempo (dobraria o custo e a pessoa podia receber duas vezes).
 */

/** A outra forma de um celular brasileiro (`+55 DD 9XXXXXXXX` ↔ `+55 DD XXXXXXXX`), ou null. */
export function outraFormaBr(e164: string): string | null {
  const com9 = /^\+55(\d{2})9(\d{8})$/.exec(e164);
  if (com9) return `+55${com9[1]}${com9[2]}`;
  // Sem o 9: só celular (começa com 6–9); fixo (2–5) não tem WhatsApp com 9.
  const sem9 = /^\+55(\d{2})([6-9]\d{7})$/.exec(e164);
  if (sem9) return `+55${sem9[1]}9${sem9[2]}`;
  return null;
}

/**
 * Onde guardar a forma que o WhatsApp aceitou para cada número digitado. O padrão é em memória
 * (some no reinício); o projeto pode passar um guardado no banco.
 */
export interface WhatsAppAddressBook {
  /** Forma que já foi entregue para este número (E.164), ou null se não se sabe. */
  get(phone: string): Promise<string | null>;
  /** A mensagem para `phone` foi entregue em `address`: usar essa forma da próxima vez. */
  remember(phone: string, address: string): Promise<void>;
}

export function memoryAddressBook(): WhatsAppAddressBook {
  const map = new Map<string, string>();
  return {
    async get(phone) {
      return map.get(phone) ?? null;
    },
    async remember(phone, address) {
      map.set(phone, address);
    },
  };
}

/**
 * Erros da Twilio que querem dizer "esse destinatário não existe/não está no WhatsApp" — os únicos
 * em que tentar a outra forma do número faz sentido. Os demais (modelo, janela de 24 h, conta,
 * limite) iam falhar igual na outra forma.
 *   21211 número inválido · 21608 Trial: número não verificado · 21614 não é celular
 *   63003 o canal não achou o endereço · 63024 destinatário inválido · 63015 Sandbox: não entrou
 *   572002 Trial: destinatário não verificado/não entrou (visto em 2026-11 numa conta trial)
 */
export const ERROS_DESTINATARIO = new Set([21211, 21608, 21614, 63003, 63015, 63024, 572002]);

/**
 * Confere o `X-Twilio-Signature` de um webhook: HMAC-SHA1 (chave = Auth Token) da URL exata
 * configurada seguida dos parâmetros POST em ordem alfabética (nome+valor), em base64.
 */
export function twilioSignatureOk(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null
): boolean {
  if (!authToken || !url || !signature) return false;
  const data =
    url +
    Object.keys(params)
      .sort()
      .map((k) => k + params[k])
      .join('');
  const esperado = createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
  const a = Buffer.from(esperado);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
