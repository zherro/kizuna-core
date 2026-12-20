'use client';

import { useCallback, useEffect, useState } from 'react';
import { readStorage, removeStorage, writeStorage } from '../../lib/helper/local-storage.helper';

/**
 * Lógica da confirmação de e-mail por código de 6 dígitos, sem visual: pedir o código, a espera
 * entre reenvios (guardada no navegador — vale mesmo recarregando a página) e validar. Cada app
 * desenha a própria tela por cima (o core tem a sua em `EmailVerificationPage`).
 *
 * Rotas padrão: `POST /api/onboarding/email/request-code` e `POST /api/onboarding/email/verify-code`
 * (`{ code }`); resposta de erro `{ error }`. Sessão caída (401) chama `onUnauthorized` — o app
 * decide para onde mandar.
 */

export const EMAIL_CODE_RESEND_KEY = 'kz-email-code-resend';
export const EMAIL_CODE_RESEND_SECONDS = 60;

const OFFLINE = 'Sem conexão. Confira sua internet e tente de novo.';

function secondsLeft(): number {
  const until = readStorage<{ until?: number }>(EMAIL_CODE_RESEND_KEY)?.until;
  return typeof until === 'number' ? Math.max(0, Math.ceil((until - Date.now()) / 1000)) : 0;
}

export type UseEmailCodeOptions = {
  requestUrl?: string;
  verifyUrl?: string;
  /** A sessão caiu (401). Sem isto, mostra um erro pedindo para entrar de novo. */
  onUnauthorized?: () => void;
  /** Começa já confirmado (a tela soube pelo servidor). */
  initiallyVerified?: boolean;
};

export type UseEmailCode = {
  /** Já pediu um código (agora, ou numa visita anterior ainda dentro da espera). */
  requested: boolean;
  verified: boolean;
  /** Segundos até poder pedir outro código (0 = pode). */
  resendIn: number;
  sending: boolean;
  verifying: boolean;
  /** Frase pronta para mostrar, ou `null`. */
  error: string | null;
  /** Pede (ou reenvia) o código. Devolve `true` se o envio deu certo. */
  request: () => Promise<boolean>;
  /** Valida o código. Devolve `true` se confirmou. */
  verify: (code: string) => Promise<boolean>;
  clearError: () => void;
};

export function useEmailCode({
  requestUrl = '/api/onboarding/email/request-code',
  verifyUrl = '/api/onboarding/email/verify-code',
  onUnauthorized,
  initiallyVerified = false,
}: UseEmailCodeOptions = {}): UseEmailCode {
  const [requested, setRequested] = useState(false);
  const [verified, setVerified] = useState(initiallyVerified);
  const [resendIn, setResendIn] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Voltou à tela dentro da espera: já mostra o campo do código e o tempo que falta. Lido depois
  // da hidratação (localStorage não existe no servidor).
  useEffect(() => {
    const t = setTimeout(() => {
      const left = secondsLeft();
      if (left > 0) {
        setRequested(true);
        setResendIn(left);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn(secondsLeft()), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const unauthorized = useCallback(() => {
    if (onUnauthorized) onUnauthorized();
    else setError('Sua sessão expirou. Entre de novo para continuar.');
  }, [onUnauthorized]);

  const request = useCallback(async () => {
    if (secondsLeft() > 0) return false;
    setError(null);
    setSending(true);
    try {
      const res = await fetch(requestUrl, { method: 'POST' });
      if (res.status === 401) {
        unauthorized();
        return false;
      }
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(
          data?.error ?? 'Não conseguimos enviar o código agora. Tente de novo em instantes.'
        );
        return false;
      }
      writeStorage(EMAIL_CODE_RESEND_KEY, {
        until: Date.now() + EMAIL_CODE_RESEND_SECONDS * 1000,
      });
      setResendIn(EMAIL_CODE_RESEND_SECONDS);
      setRequested(true);
      return true;
    } catch {
      setError(OFFLINE);
      return false;
    } finally {
      setSending(false);
    }
  }, [requestUrl, unauthorized]);

  const verify = useCallback(
    async (raw: string) => {
      setError(null);
      const code = raw.trim();
      if (!/^\d{6}$/.test(code)) {
        setError('O código tem 6 números. Confira no e-mail e digite de novo.');
        return false;
      }
      setVerifying(true);
      try {
        const res = await fetch(verifyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        });
        if (res.status === 401) {
          unauthorized();
          return false;
        }
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        if (!res.ok) {
          setError(data?.error ?? 'Não conseguimos confirmar o código. Tente de novo.');
          return false;
        }
        removeStorage(EMAIL_CODE_RESEND_KEY);
        setResendIn(0);
        setVerified(true);
        return true;
      } catch {
        setError(OFFLINE);
        return false;
      } finally {
        setVerifying(false);
      }
    },
    [verifyUrl, unauthorized]
  );

  const clearError = useCallback(() => setError(null), []);

  return { requested, verified, resendIn, sending, verifying, error, request, verify, clearError };
}
