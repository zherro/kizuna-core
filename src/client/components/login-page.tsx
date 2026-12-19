'use client';

import { useEffect, useState } from 'react';
import { useAuth, type PublicSession } from '../providers/auth-provider';
import { LoginForm, type LoginIdentifier } from './auth/login-form';
import { oauthErrorMessage } from './auth/oauth-errors';
import { isSafeLocalPath } from '../../shared/url/safe-local-path';

/**
 * Full, working login screen backed by the core auth handlers (`POST /api/auth/login`).
 * O formulário mora em `auth/login-form` (reusado pelo `AuthModal`); aqui só o redirect.
 */
interface LoginPageProps {
  onLoginSuccess?: (user: PublicSession) => void;
  /** Where to send the user after a successful login (and if already authenticated). */
  redirectTo?: string;
  /** Endpoint that accepts `{ email, password }` and returns `{ message, user }`. */
  loginEndpoint?: string;
  /** Link to the registration screen. Pass `null` to hide the "sign up" line. */
  registerHref?: string | null;
  /** Link para "Esqueci minha senha". Pass `null` to hide. */
  forgotPasswordHref?: string | null;
  /** Textos do cartão e destaque do "Criar conta" — repassados ao `LoginForm`. */
  title?: string;
  description?: string;
  registerAs?: 'link' | 'button';
  soft?: boolean;
  /** Aceita, além do e-mail, outro identificador (ex.: matrícula) — ver `LoginForm`. */
  loginIdentifier?: LoginIdentifier;
}

export function LoginPageContent({
  onLoginSuccess,
  redirectTo = '/painel',
  ...formProps
}: LoginPageProps) {
  const { user } = useAuth();
  const [oauthError, setOauthError] = useState<string | null>(null);

  // `?returnTo=` (vindo de um login social que falhou ou de um link) vence o padrão, se for local.
  const [target, setTarget] = useState(redirectTo);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('erro');
    if (code) setOauthError(oauthErrorMessage(code));
    const back = params.get('returnTo');
    if (isSafeLocalPath(back)) {
      setTarget(back);
    }
  }, []);

  // Navegação completa (não `router.push`): o cache do roteador guarda a versão deslogada de
  // /painel (que redireciona para /login) e o usuário voltaria para cá depois de entrar.
  useEffect(() => {
    if (user) window.location.replace(target);
  }, [user, target]);

  return (
    <div className="flex w-full flex-col items-center gap-4">
      {oauthError ? (
        <p
          role="alert"
          className="w-full max-w-md rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300"
        >
          {oauthError}
        </p>
      ) : null}
      <LoginForm
        {...formProps}
        onSuccess={(u) => {
          onLoginSuccess?.(u);
          // Recarrega de verdade: não depende do contexto de auth atualizar a tempo.
          window.location.replace(target);
        }}
      />
    </div>
  );
}
