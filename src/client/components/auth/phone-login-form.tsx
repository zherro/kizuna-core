'use client';

import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useAuth, type PublicSession } from '../../providers/auth-provider';
import { TurnstileWidget } from '../captcha';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { isCaptchaRequired } from '../captcha/captcha-config';

type PhoneLoginFormProps = {
  onSuccess?: (user: PublicSession) => void;
  /**
   * `login` (padrão): entra/cria conta pelo celular. `verify_phone`: conta já logada adicionando e
   * verificando o celular — chama `onVerified` em vez de `onSuccess`.
   */
  purpose?: 'login' | 'verify_phone';
  onVerified?: () => void;
  /** Volta para o login por email. */
  onBack?: () => void;
  requestEndpoint?: string;
  verifyEndpoint?: string;
};

type RequestResponse = {
  message: string;
  phone?: string;
  resendInSec?: number;
  codeLength?: number;
};

/** Máscara leve de celular BR enquanto digita: (65) 99999-8888. */
function formatPhone(value: string): string {
  const d = value.replace(/\D+/g, '').slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/**
 * Erro do passo atual, logo abaixo do campo (ligado por `aria-describedby`). Ícone + texto: não
 * depende só da cor para ser notado.
 */
function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="flex items-start gap-1.5 text-sm font-medium text-red-700 dark:text-red-400"
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

/**
 * Login por celular em dois passos: número → código. Conta nova é criada no primeiro login.
 * O envio real depende do provedor configurado no servidor (`otp.providers`). Campos e botões
 * com 48 px e texto de 16 px: toque fácil no celular, sem o zoom do iPhone em input < 16 px.
 */
export function PhoneLoginForm({
  onSuccess,
  purpose = 'login',
  onVerified,
  onBack,
  requestEndpoint = '/api/auth/otp/request',
  verifyEndpoint = '/api/auth/otp/verify',
}: PhoneLoginFormProps) {
  const { setUser } = useAuth();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [codeLength, setCodeLength] = useState(6);
  const [maskedPhone, setMaskedPhone] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  // Token do Turnstile é de uso único: após cada tentativa, `captchaKey` recria o widget para
  // gerar outro — sem isso o botão ficava travado depois de um erro (ex.: senha errada).
  const [captchaKey, setCaptchaKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const captchaRequired = isCaptchaRequired();

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const requestCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(requestEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, captchaToken, purpose }),
      });
      const data = (await res.json().catch(() => ({}))) as RequestResponse;
      if (!res.ok) {
        setError(data.message || 'Não conseguimos enviar o código. Tente de novo.');
        setCaptchaToken(null);
        setCaptchaKey((k) => k + 1);
        return;
      }
      setMaskedPhone(data.phone ?? phone);
      setCodeLength(data.codeLength ?? 6);
      setResendIn(data.resendInSec ?? 60);
      setCode('');
      setStep('code');
    } catch {
      setError('Sem conexão. Confira a internet e tente de novo.');
      setCaptchaToken(null);
      setCaptchaKey((k) => k + 1);
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(verifyEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, code, purpose }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        user?: PublicSession;
      };
      if (purpose === 'verify_phone') {
        if (!res.ok) {
          setError(data.message || 'Código errado. Confira os números e tente de novo.');
          return;
        }
        onVerified?.();
        return;
      }
      if (!res.ok || !data.user) {
        setError(data.message || 'Código errado. Confira os números e tente de novo.');
        return;
      }
      setUser(data.user);
      onSuccess?.(data.user);
    } catch {
      setError('Sem conexão. Confira a internet e tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  const phoneDigits = phone.replace(/\D+/g, '');

  return (
    <div className="space-y-4">
      {step === 'phone' ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void requestCode();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="otp-phone" className="block text-[0.9375rem]">
              Celular
            </Label>
            <Input
              id="otp-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              placeholder="(65) 99999-9999"
              className="h-12 text-base"
              value={phone}
              onChange={(e) => setPhone(formatPhone(e.target.value))}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'otp-phone-error otp-phone-hint' : 'otp-phone-hint'}
            />
            {error ? <FieldError id="otp-phone-error" message={error} /> : null}
            <p id="otp-phone-hint" className="text-sm text-muted-foreground">
              {purpose === 'verify_phone'
                ? 'Vamos enviar um código para confirmar o número.'
                : 'Vamos enviar um código de acesso.'}
            </p>
          </div>
          <TurnstileWidget key={captchaKey} onToken={setCaptchaToken} />
          <Button
            type="submit"
            className="h-12 w-full text-base"
            disabled={busy || phoneDigits.length < 11 || (captchaRequired && !captchaToken)}
          >
            {busy ? 'Enviando…' : 'Receber código'}
          </Button>
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void verifyCode();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="otp-code" className="block text-[0.9375rem]">
              Código enviado para {maskedPhone}
            </Label>
            <Input
              id="otp-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={codeLength}
              placeholder={'0'.repeat(codeLength)}
              className="h-12 text-center text-lg tracking-[0.4em]"
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D+/g, '').slice(0, codeLength));
                if (error) setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'otp-code-error' : undefined}
              autoFocus
            />
            {error ? <FieldError id="otp-code-error" message={error} /> : null}
          </div>
          <Button
            type="submit"
            className="h-12 w-full text-base"
            disabled={busy || code.length !== codeLength}
          >
            {busy ? 'Validando…' : purpose === 'verify_phone' ? 'Verificar' : 'Entrar'}
          </Button>
          <div className="flex items-center justify-between text-[0.9375rem]">
            <button
              type="button"
              className="min-h-11 text-muted-foreground hover:underline"
              onClick={() => {
                setStep('phone');
                setError(null);
              }}
            >
              Trocar número
            </button>
            <button
              type="button"
              className="min-h-11 font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
              disabled={busy || resendIn > 0}
              onClick={() => {
                // Token do Turnstile é de uso único: com captcha ligado, volta ao passo do número.
                if (captchaRequired) {
                  setCaptchaToken(null);
                  setCaptchaKey((k) => k + 1);
                  setStep('phone');
                  return;
                }
                void requestCode();
              }}
            >
              {resendIn > 0 ? `Reenviar em ${resendIn} s` : 'Reenviar código'}
            </button>
          </div>
        </form>
      )}

      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 w-full text-center text-[0.9375rem] text-muted-foreground hover:underline"
        >
          Entrar com e-mail
        </button>
      ) : null}
    </div>
  );
}
