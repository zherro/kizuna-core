'use client';

import Link from 'next/link';
import { useState } from 'react';
import * as Yup from 'yup';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { TurnstileWidget } from '../captcha';
import { useAuth, type PublicSession } from '../../providers/auth-provider';
import { useForm } from '../../hooks/use-form';
import { cn } from '../../../lib/utils';
import { Button } from '../ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Input } from '../ui/input';
import { PasswordInput } from '../ui/password-input';
import { Label } from '../ui/label';
import { SocialLoginButtons } from './social-login-buttons';
import { PhoneLoginForm } from './phone-login-form';
import { isCaptchaRequired } from '../captcha/captcha-config';

type RegisterResponse = { message: string; user?: PublicSession };

type RegisterFormProps = {
  onSuccess?: (user: PublicSession) => void;
  /** Endpoint that accepts `{ name, email, password, acceptTerms }`. Mesmo default de hoje. */
  registerEndpoint?: string;
  /** Link to the login screen. Pass `null` to hide the "already have an account" line. Mesmo default de hoje. */
  loginHref?: string | null;
  onSwitchToLogin?: () => void;
  /** Link to the terms-of-use page shown next to the accept checkbox. */
  termsHref?: string;
  /**
   * Mostra (e exige) o checkbox "Eu li e aceito os termos de uso". Padrão `true` (como sempre
   * foi). `false`: o formulário fica sem checkbox e não manda `acceptTerms` — para o app que
   * colhe o aceite em outro passo (ex.: depois do cadastro). Combine com
   * `createRegisterHandler(rpc, { requireTerms: false })` no servidor.
   */
  requireTerms?: boolean;
  /** Título/descrição do cartão. Padrão: "Registre-se" / "Crie sua conta para comecar.". */
  title?: string;
  description?: string;
  /** Cartão "soft" (ver `LoginForm`): sem borda, cantos grandes, sombra difusa e textos maiores. */
  soft?: boolean;
};

export function RegisterForm({
  onSuccess,
  registerEndpoint = '/api/auth/register',
  loginHref = '/login',
  onSwitchToLogin,
  termsHref = '/termos',
  requireTerms = true,
  title = 'Registre-se',
  description = 'Crie sua conta para comecar.',
  soft = false,
}: RegisterFormProps) {
  const { setUser } = useAuth();
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  // Token do Turnstile é de uso único: após cada tentativa, `captchaKey` recria o widget para
  // gerar outro — sem isso o botão ficava travado depois de um erro (ex.: senha errada).
  const [captchaKey, setCaptchaKey] = useState(0);
  const [usePhone, setUsePhone] = useState(false);
  const captchaRequired = isCaptchaRequired();

  const form = useForm({
    initialValues: {
      name: '',
      email: '',
      password: '',
      confirmPassword: '',
      acceptTerms: false,
    },
    validationSchema: Yup.object({
      name: Yup.string().trim().required('Informe seu nome.'),
      email: Yup.string().email('Informe um email valido.').required('Informe o email.'),
      password: Yup.string()
        .min(8, 'A senha precisa ter pelo menos 8 caracteres.')
        .required('Informe a senha.'),
      confirmPassword: Yup.string()
        .oneOf([Yup.ref('password')], 'As senhas nao conferem.')
        .required('Confirme sua senha.'),
      acceptTerms: requireTerms
        ? Yup.boolean().oneOf([true], 'Você precisa aceitar os termos para continuar.')
        : Yup.boolean(),
    }),
    onSubmit: async (values, { setError, setSuccess }) => {
      try {
        const response = await fetch(registerEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: values.name,
            email: values.email,
            password: values.password,
            ...(requireTerms ? { acceptTerms: values.acceptTerms } : {}),
            captchaToken,
          }),
        });

        const data = (await response.json()) as RegisterResponse;

        if (!response.ok) {
          setError(data.message || 'Nao foi possivel criar a conta.');
          setCaptchaToken(null);
          setCaptchaKey((k) => k + 1);
          return;
        }

        if (data.user) {
          setUser(data.user);
          onSuccess?.(data.user);
        }
        setSuccess(data.message || 'Conta criada com sucesso.');
      } catch {
        setError('Erro de conexao com o servidor.');
        setCaptchaToken(null);
        setCaptchaKey((k) => k + 1);
      }
    },
  });
  const { formik } = form;

  return (
    <Card
      className={cn(
        'mx-auto w-full max-w-md',
        soft &&
          'rounded-3xl border-0 bg-card/90 p-2 shadow-[0_28px_70px_-24px_color-mix(in_oklch,var(--primary)_55%,transparent)] sm:p-4',
      )}
    >
      <CardHeader>
        <CardTitle className={soft ? 'font-display text-2xl' : undefined}>{title}</CardTitle>
        <CardDescription className={soft ? 'text-base' : undefined}>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {usePhone ? (
          <PhoneLoginForm onSuccess={onSuccess} onBack={() => setUsePhone(false)} />
        ) : (
          <>
            <SocialLoginButtons large={soft} onPhoneLogin={() => setUsePhone(true)} />
            <form onSubmit={form.handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name">Nome</Label>
                <Input
                  id="name"
                  name="name"
                  type="text"
                  required
                  value={formik.values.name}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  placeholder="Seu nome"
                />
                {formik.touched.name && formik.errors.name ? (
                  <p className="text-xs text-red-600 dark:text-red-300">{formik.errors.name}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  required
                  value={formik.values.email}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  placeholder="seuemail@exemplo.com"
                />
                {formik.touched.email && formik.errors.email ? (
                  <p className="text-xs text-red-600 dark:text-red-300">{formik.errors.email}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Senha</Label>
                <PasswordInput
                  id="password"
                  name="password"
                  required
                  minLength={8}
                  value={formik.values.password}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  placeholder="Mínimo 8 caracteres"
                />
                {formik.touched.password && formik.errors.password ? (
                  <p className="text-xs text-red-600 dark:text-red-300">{formik.errors.password}</p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirmar senha</Label>
                <PasswordInput
                  id="confirm-password"
                  name="confirmPassword"
                  required
                  minLength={8}
                  value={formik.values.confirmPassword}
                  onChange={formik.handleChange}
                  onBlur={formik.handleBlur}
                  placeholder="Repita sua senha"
                />
                {formik.touched.confirmPassword && formik.errors.confirmPassword ? (
                  <p className="text-xs text-red-600 dark:text-red-300">
                    {formik.errors.confirmPassword}
                  </p>
                ) : null}
              </div>

              {requireTerms ? (
                <>
                  <div className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3">
                    <input
                      id="accept-terms"
                      name="acceptTerms"
                      type="checkbox"
                      checked={formik.values.acceptTerms}
                      onChange={formik.handleChange}
                      onBlur={formik.handleBlur}
                      className="mt-1 h-4 w-4 rounded border-input accent-[var(--primary)]"
                    />
                    <Label
                      htmlFor="accept-terms"
                      className="text-sm leading-6 text-muted-foreground"
                    >
                      Eu li e aceito os{' '}
                      <Link href={termsHref} className="font-medium text-primary hover:underline">
                        termos de uso
                      </Link>
                      .
                    </Label>
                  </div>
                  {formik.touched.acceptTerms && formik.errors.acceptTerms ? (
                    <p className="text-xs text-red-600 dark:text-red-300">
                      {formik.errors.acceptTerms}
                    </p>
                  ) : null}
                </>
              ) : null}

              {form.error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/40 dark:text-red-300"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>{form.error}</p>
                </div>
              ) : null}

              {form.success ? (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>{form.success}</p>
                </div>
              ) : null}

              <TurnstileWidget key={captchaKey} onToken={setCaptchaToken} />

              <Button
                type="submit"
                className="w-full"
                disabled={form.submitting || (captchaRequired && !captchaToken)}
              >
                {form.submitting ? 'Criando...' : 'Criar conta'}
              </Button>

              {onSwitchToLogin ? (
                <p className="text-center text-sm text-muted-foreground">
                  Ja tem conta?{' '}
                  <button
                    type="button"
                    onClick={onSwitchToLogin}
                    className="font-medium text-primary hover:underline"
                  >
                    Fazer login
                  </button>
                </p>
              ) : loginHref ? (
                <p className="text-center text-sm text-muted-foreground">
                  Ja tem conta?{' '}
                  <Link href={loginHref} className="font-medium text-primary hover:underline">
                    Fazer login
                  </Link>
                </p>
              ) : null}
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
