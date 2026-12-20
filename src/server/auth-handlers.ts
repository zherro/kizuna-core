/**
 * Auth route handler factories. A new project wires these into:
 * - src/app/api/auth/login/route.ts    → `export const POST = createLoginHandler(pgrstRpc)`
 * - src/app/api/auth/register/route.ts → `export const POST = createRegisterHandler(pgrstRpc)`
 * - src/app/api/auth/logout/route.ts   → `export const POST = createLogoutHandler()`
 *
 * Depends on two RPCs existing in the project's Postgres schema:
 * `fun_auth__login_with_perms(p_login, p_password)` and `fun_auth__signup_bootstrap(p_login, p_password)`.
 */

import { NextResponse } from 'next/server';
import { trustedClientIp } from './client-ip';
import { randomUUID } from 'node:crypto';
import type { PermissionMap } from '../types/auth';
import { apiError } from './api-error';
import {
  signSession,
  getSession,
  verifySession,
  SESSION_COOKIE_NAME,
  maskEmail,
  getDisplayNameFromEmail,
  getDisplayName,
  isValidEmail,
  isConfigError,
} from './auth';
import { verifyCaptcha } from './captcha';
import { MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE } from './password-set';
import { persistSessionRevocation, revokeSessionToken } from './account/session-revocation';
import { purposeAuthHeader } from './session-issue';
import { checkLockout, recordLoginFailure, clearLoginFailures } from './login-lockout';
import { safeReportAccountRecreation } from './account/report-recreation';
import { restaurarRoot } from './ver-como-handlers';
import { VER_COMO_COOKIE_ROOT } from './ver-como';

export type LoginRequestBody = {
  email?: string;
  password?: string;
  /** Token do Cloudflare Turnstile — só verificado quando `isCaptchaEnabled()` (keys nas envs). */
  captchaToken?: string | null;
};

export type RegisterRequestBody = {
  name?: string;
  email?: string;
  password?: string;
  acceptTerms?: boolean;
  captchaToken?: string | null;
};

export type LogoutRequestBody = Record<string, never>;

type PgrstRpc = (name: string, payload: any, opts?: any) => Promise<Response>;

function asError(error: unknown): Error {
  if (error instanceof Error) return error;
  return new Error(typeof error === 'string' ? error : JSON.stringify(error));
}

const clientIp = trustedClientIp;

/**
 * Tira e-mails de um texto de erro do Postgres/PostgREST antes de ir para log ou resposta — ex.:
 * `Key (email)=(fulano@x.com) already exists.` → `Key (email)=(fu***@x.com) already exists.`.
 * Outro valor dentro de `Key (...)=(...)` (login, CPF…) vira `***`.
 */
export function maskPgErrorText(text: string | undefined): string | undefined {
  if (!text) return text;
  const emailRe = /[^\s@()<>,;:"']+@[^\s@()<>,;:"']+/g;
  return text
    .replace(/(Key \([^)]*\)=\()([^)]*)(\))/g, (_m, open: string, value: string, close: string) => {
      const masked = value.includes('@') ? value.replace(emailRe, (e) => maskEmail(e)) : '***';
      return `${open}${masked}${close}`;
    })
    .replace(emailRe, (e) => (e.includes('***@') ? e : maskEmail(e)));
}

/** Lê um cookie do header `Cookie` da requisição (sem depender de `next/headers`). */
function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Resposta padrão para captcha recusado: 400 (ausente/inválido) ou 503 quando o Turnstile não
 * respondeu em produção (fail-closed) — aí com a mensagem amigável do `verifyCaptcha`.
 */
function captchaRejection(reason: string, message?: string): Response {
  const unavailable = reason === 'unavailable';
  return NextResponse.json(
    {
      message: message ?? 'Verificacao de seguranca falhou. Recarregue a pagina e tente novamente.',
      error: apiError({
        code: unavailable ? '503' : '400',
        message: 'captcha_failed',
        details: reason,
      }),
    },
    { status: unavailable ? 503 : 400 }
  );
}

/**
 * Factory para criar handler de LOGIN.
 * Novo projeto passa sua função `pgrstRpc` (ver `@kizuna/core/server`'s `pgrstRpc`).
 */
export function createLoginHandler(pgrstRpc: PgrstRpc) {
  return async function handleLogin(request: Request): Promise<Response> {
    const requestId = randomUUID();

    let body: LoginRequestBody;
    try {
      body = (await request.json()) as LoginRequestBody;
    } catch (error) {
      const err = asError(error);
      console.error('[auth.login] invalid_json_body', {
        requestId,
        method: request.method,
        path: new URL(request.url).pathname,
        error: err.message,
      });
      return NextResponse.json({ message: 'Corpo da requisicao invalido.' }, { status: 400 });
    }

    const email = body.email?.trim() ?? '';
    const password = body.password?.trim() ?? '';
    const emailMasked = maskEmail(email);

    if (!email || !password) {
      console.warn('[auth.login] missing_credentials', {
        requestId,
        path: new URL(request.url).pathname,
        hasEmail: Boolean(email),
        hasPassword: Boolean(password),
      });
      return NextResponse.json({ message: 'Informe email e senha.' }, { status: 400 });
    }

    // Lockout progressivo: bloqueia por login e por IP após senhas erradas repetidas (escala
    // conforme o número de falhas). Complementa o rate-limit por IP do projeto consumidor.
    const ip = clientIp(request);
    const lockKeys = [`login:${email.toLowerCase()}`, ...(ip ? [`ip:${ip}`] : [])];
    for (const key of lockKeys) {
      const lock = checkLockout(key);
      if (lock.locked) {
        console.warn('[auth.login] locked_out', {
          requestId,
          path: new URL(request.url).pathname,
          email: emailMasked,
          key: key.startsWith('login:') ? 'login' : 'ip',
          retryAfterSec: lock.retryAfterSec,
        });
        return NextResponse.json(
          {
            message: 'Muitas tentativas com senha incorreta. Aguarde antes de tentar de novo.',
          },
          { status: 429, headers: { 'Retry-After': String(lock.retryAfterSec) } }
        );
      }
    }

    // Captcha (Cloudflare Turnstile) — no-op quando desabilitado / sem key nas envs.
    const captcha = await verifyCaptcha(body.captchaToken, ip || null);
    if (!captcha.ok) {
      console.warn('[auth.login] captcha_failed', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        reason: captcha.reason,
      });
      return captchaRejection(captcha.reason, captcha.message);
    }

    try {
      const rpcRes = await pgrstRpc(
        'fun_auth__login_with_perms',
        { p_login: email, p_password: password },
        // funções vivem no schema auth; sem o header o PostgREST procura no 1º de PGRST_DB_SCHEMAS
        // `purpose: login` (sql/0120): direto no PostgREST, sem esse claim, o anon é recusado.
        { auth: purposeAuthHeader('login'), schema: 'auth' }
      );

      const rpcJson = (await rpcRes.json().catch(() => null)) as Record<string, unknown> | null;
      const data = ((rpcJson?.data ?? rpcJson) as Record<string, unknown> | null) ?? null;
      const userId = (data?.user_id ?? data?.user_uid) as string | undefined;
      const tenantId = (data?.tenant_id ?? data?.tenant_uid) as string | undefined;
      const tenantType = data?.tenant_type as string | undefined;
      const perms = data?.perms as PermissionMap | undefined;
      const isRoot = data?.is_root as boolean | undefined;

      if (!rpcRes.ok) {
        const details =
          (rpcJson?.details as string | undefined) ||
          (rpcJson?.hint as string | undefined) ||
          (rpcJson?.message as string | undefined);

        console.warn('[auth.login] invalid_credentials_from_postgrest', {
          requestId,
          path: new URL(request.url).pathname,
          postgrestStatus: rpcRes.status,
          email: emailMasked,
          details,
        });

        for (const key of lockKeys) recordLoginFailure(key);

        return NextResponse.json(
          {
            message: 'Credenciais invalidas.',
            error: apiError({ code: '401', message: 'invalid_credentials', details }),
          },
          { status: 401 }
        );
      }

      if (!userId || !tenantId) {
        console.error('[auth.login] missing_identity_fields', {
          requestId,
          path: new URL(request.url).pathname,
          email: emailMasked,
          hasUserId: Boolean(userId),
          hasTenantId: Boolean(tenantId),
          responseKeys: data ? Object.keys(data) : [],
        });
        // Login inexistente também é falha de autenticação (a RPC devolve 200 + corpo vazio
        // quando o email não existe) — conta pro lockout igual a senha errada.
        for (const key of lockKeys) recordLoginFailure(key);
        return NextResponse.json({ message: 'Credenciais invalidas.' }, { status: 401 });
      }

      // Login OK — zera o contador de falhas do login e do IP.
      for (const key of lockKeys) clearLoginFailures(key);

      const displayName = getDisplayNameFromEmail(email);
      const token = signSession({
        user_id: userId,
        tenant_id: tenantId,
        tenant_type: tenantType,
        perms,
        login: email,
        display_name: displayName,
        is_root: isRoot,
      });

      const response = NextResponse.json({
        message: 'Login realizado com sucesso.',
        user: {
          user_id: userId,
          display_name: displayName,
          login: email,
          tenant_type: tenantType,
          perms,
          is_root: isRoot,
        },
      });

      response.cookies.set({
        name: 'session',
        value: token,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      });

      console.info('[auth.login] success', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        userId,
        tenantId,
      });

      return response;
    } catch (error) {
      const err = asError(error);
      console.error('[auth.login] unexpected_error', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        error: err.message,
        stack: err.stack,
      });

      if (isConfigError(err.message)) {
        return NextResponse.json(
          {
            message: 'Configuracao de autenticacao incompleta no servidor.',
            error: apiError({
              code: 'AUTH_CONFIG_MISSING',
              message: 'missing_jwt_secret_env',
              details: 'Defina PGRST_JWT_SECRET (ou JWT_SECRET) no ambiente.',
            }),
          },
          { status: 500 }
        );
      }
      return NextResponse.json(
        { message: 'Erro inesperado. Tente novamente mais tarde.' },
        { status: 500 }
      );
    }
  };
}

export type RegisterHandlerOptions = {
  /**
   * Exige `acceptTerms: true` no corpo (padrão `true`, como sempre foi). `false`: o cadastro não
   * cobra o aceite — para o app que colhe e grava o aceite dos termos em outro passo (ex.: um
   * boas-vindas depois do cadastro). Combine com `<RegisterForm requireTerms={false} />`.
   */
  requireTerms?: boolean;
  /**
   * Exige `name` no corpo (padrão `true`, como sempre foi). `false`: aceita o cadastro só com
   * e-mail e senha — para o app que pede o nome depois (ex.: um boas-vindas). Sem nome, o
   * `display_name` da sessão sai do e-mail, igual ao do login (`getDisplayName`).
   */
  requireName?: boolean;
};

/**
 * Factory para criar handler de REGISTER.
 */
export function createRegisterHandler(
  pgrstRpc: PgrstRpc,
  { requireTerms = true, requireName = true }: RegisterHandlerOptions = {}
) {
  return async function handleRegister(request: Request): Promise<Response> {
    const requestId = randomUUID();

    let body: RegisterRequestBody;
    try {
      body = (await request.json()) as RegisterRequestBody;
    } catch (error) {
      const err = asError(error);
      console.error('[auth.register] invalid_json_body', {
        requestId,
        method: request.method,
        path: new URL(request.url).pathname,
        error: err.message,
      });
      return NextResponse.json({ message: 'Corpo da requisicao invalido.' }, { status: 400 });
    }

    const name = body.name?.trim() ?? '';
    const email = body.email?.trim() ?? '';
    const password = body.password?.trim() ?? '';
    const acceptTerms = body.acceptTerms === true;
    const emailMasked = maskEmail(email);

    if ((requireName && !name) || !email || !password) {
      console.warn('[auth.register] missing_required_fields', {
        requestId,
        path: new URL(request.url).pathname,
        hasName: Boolean(name),
        hasEmail: Boolean(email),
        hasPassword: Boolean(password),
        acceptTerms,
      });
      return NextResponse.json(
        { message: requireName ? 'Preencha nome, email e senha.' : 'Preencha e-mail e senha.' },
        { status: 400 }
      );
    }

    if (!isValidEmail(email)) {
      return NextResponse.json({ message: 'Email invalido.' }, { status: 400 });
    }

    // Mínimo só para senha NOVA (8). O login não cobra mínimo: quem já tem senha de 6/7 entra.
    // O `.trim()` acima é igual ao do login — tirar de um lado só trancaria quem cadastrou com
    // espaço no começo/fim.
    if (password.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json({ message: PASSWORD_TOO_SHORT_MESSAGE }, { status: 400 });
    }

    if (requireTerms && !acceptTerms) {
      return NextResponse.json(
        { message: 'Você precisa aceitar os termos para criar a conta.' },
        { status: 400 }
      );
    }

    // Captcha (Cloudflare Turnstile) — no-op quando desabilitado / sem key nas envs.
    const captcha = await verifyCaptcha(body.captchaToken, clientIp(request) || null);
    if (!captcha.ok) {
      console.warn('[auth.register] captcha_failed', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        reason: captcha.reason,
      });
      return captchaRejection(captcha.reason, captcha.message);
    }

    try {
      // Step 1: Signup
      const signupRes = await pgrstRpc(
        'fun_auth__signup_bootstrap',
        { p_login: email, p_password: password },
        // funções vivem no schema auth; sem o header o PostgREST procura no 1º de PGRST_DB_SCHEMAS.
        // JWT com purpose=signup: o banco recusa o cadastro direto no PostgREST (migration 0060).
        { auth: purposeAuthHeader('signup'), schema: 'auth' }
      );

      const signupJson =
        ((await signupRes.json().catch(() => null)) as Record<string, unknown> | null) ?? null;

      if (!signupRes.ok) {
        // O Postgres põe o e-mail no erro (`Key (email)=(…)`): mascarado antes de log/resposta.
        const signupErrorMessage = maskPgErrorText(signupJson?.message as string | undefined) ?? '';
        const signupErrorDetails = maskPgErrorText(
          (signupJson?.details as string | undefined) ||
            (signupJson?.hint as string | undefined) ||
            (signupJson?.error as string | undefined)
        );
        const signupErrorCode = String((signupJson?.code as string | number | undefined) ?? '');

        if (
          signupErrorCode === '23505' ||
          /users_email_key|already exists|duplicate key/i.test(
            `${signupErrorMessage} ${signupErrorDetails ?? ''}`
          )
        ) {
          console.warn('[auth.register] duplicate_email', {
            requestId,
            path: new URL(request.url).pathname,
            email: emailMasked,
            signupErrorCode,
            signupErrorDetails,
          });
          return NextResponse.json({ message: 'Ja existe conta com este email.' }, { status: 409 });
        }

        console.error('[auth.register] signup_rpc_failed', {
          requestId,
          path: new URL(request.url).pathname,
          email: emailMasked,
          postgrestStatus: signupRes.status,
          signupErrorCode,
          signupErrorMessage,
          signupErrorDetails,
        });

        return NextResponse.json(
          {
            message: 'Nao foi possivel criar a conta agora.',
            error: apiError({
              code: signupErrorCode || '400',
              message: 'temporary_auth_failure',
              details: `${signupErrorMessage} ==> ${signupErrorDetails ?? ''}`,
            }),
          },
          { status: 400 }
        );
      }

      // Step 2: Auto-login
      const loginRes = await pgrstRpc(
        'fun_auth__login_with_perms',
        { p_login: email, p_password: password },
        // funções vivem no schema auth; sem o header o PostgREST procura no 1º de PGRST_DB_SCHEMAS
        // `purpose: login` (sql/0120): direto no PostgREST, sem esse claim, o anon é recusado.
        { auth: purposeAuthHeader('login'), schema: 'auth' }
      );

      const loginJson =
        ((await loginRes.json().catch(() => null)) as Record<string, unknown> | null) ?? null;
      const loginData = ((loginJson?.data ?? loginJson) as Record<string, unknown> | null) ?? null;

      const userId = (loginData?.user_id ?? loginData?.user_uid) as string | undefined;
      const tenantId = (loginData?.tenant_id ?? loginData?.tenant_uid) as string | undefined;
      const tenantType = loginData?.tenant_type as string | undefined;
      const perms = loginData?.perms as PermissionMap | undefined;
      const isRoot = loginData?.is_root as boolean | undefined;

      if (!loginRes.ok || !userId || !tenantId) {
        console.error('[auth.register] auto_login_failed', {
          requestId,
          path: new URL(request.url).pathname,
          email: emailMasked,
          postgrestStatus: loginRes.status,
          hasUserId: Boolean(userId),
          hasTenantId: Boolean(tenantId),
        });
        return NextResponse.json(
          {
            message: 'Conta criada, mas nao foi possivel autenticar automaticamente.',
            error: apiError({
              code: '500',
              message: 'login_with_perms_failed',
              details:
                (loginJson?.details as string | undefined) ||
                (loginJson?.hint as string | undefined) ||
                (loginJson?.message as string | undefined),
            }),
          },
          { status: 500 }
        );
      }

      // Mesmo e-mail de uma conta excluída → ticket para o root (nunca falha o cadastro).
      await safeReportAccountRecreation({ login: email, newUserId: userId });

      const displayName = getDisplayName(name, email);
      const token = signSession({
        user_id: userId,
        tenant_id: tenantId,
        tenant_type: tenantType,
        perms,
        login: email,
        display_name: displayName,
        is_root: isRoot,
      });

      const response = NextResponse.json(
        {
          message: 'Conta criada com sucesso.',
          user: {
            user_id: userId,
            display_name: displayName,
            login: email,
            tenant_type: tenantType,
            perms,
            is_root: isRoot,
          },
        },
        { status: 201 }
      );

      response.cookies.set({
        name: 'session',
        value: token,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      });

      console.info('[auth.register] success', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        userId,
        tenantId,
      });

      return response;
    } catch (error) {
      const err = asError(error);
      console.error('[auth.register] unexpected_error', {
        requestId,
        path: new URL(request.url).pathname,
        email: emailMasked,
        error: err.message,
        stack: err.stack,
      });

      if (isConfigError(err.message)) {
        return NextResponse.json(
          {
            message: 'Configuracao de autenticacao incompleta no servidor.',
            error: apiError({
              code: 'AUTH_CONFIG_MISSING',
              message: 'missing_jwt_secret_env',
              details: 'Defina PGRST_JWT_SECRET (ou JWT_SECRET) no ambiente.',
            }),
          },
          { status: 500 }
        );
      }
      return NextResponse.json(
        { message: 'Erro interno. Tente novamente mais tarde.' },
        { status: 500 }
      );
    }
  };
}

/**
 * Factory para criar handler de LOGOUT.
 * Durante o "ver como usuário", sair da conta é voltar para a conta do root (`restaurarRoot`).
 */
export function createLogoutHandler() {
  return async function handleLogout(request: Request): Promise<Response> {
    // Encerra ESTA sessão no servidor, não só no navegador: quem copiou o JWT não consegue mais
    // usá-lo (o proxy passa a tratá-lo como revogado). Outros aparelhos seguem logados. Vale
    // também para a sessão do "ver como usuário" que está sendo encerrada abaixo.
    const token = readCookie(request, SESSION_COOKIE_NAME);
    const current = token ? verifySession(token) : null;
    if (current?.user_id && typeof current.iat === 'number') {
      const exp = (current as { exp?: unknown }).exp;
      const expSec = typeof exp === 'number' ? exp : undefined;
      revokeSessionToken(current.user_id, current.iat, expSec);
      // R8-3: no banco também — a lista em memória some no próximo deploy.
      await persistSessionRevocation(current.user_id, current.iat, expSec);
    }

    const restored = await restaurarRoot(request, 'logout');
    if (restored.ok) return restored.response;

    const response = NextResponse.json({ message: 'Logout realizado com sucesso.' });

    response.cookies.set({
      name: 'session',
      value: '',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      secure: process.env.NODE_ENV === 'production',
    });
    // Um `session_root` que tenha sobrado (visão encerrada fora do fluxo) também sai.
    response.cookies.set({ name: VER_COMO_COOKIE_ROOT, value: '', path: '/', maxAge: 0 });

    return response;
  };
}

/**
 * `GET /api/auth/me` — devolve a sessão atual (`{ user }`) ou `{ user: null }`,
 * lendo o cookie de sessão. Serve para o `AuthProvider` hidratar do lado
 * cliente quando o layout raiz NÃO lê cookie (páginas públicas estáticas —
 * ver docs/manutencao/hardening.md). O payload é o mesmo shape que `createLoginHandler`
 * retorna em `user`.
 */
export function createMeHandler() {
  return async function GET() {
    const session = await getSession();
    if (!session) return NextResponse.json({ user: null });
    return NextResponse.json({
      user: {
        user_id: session.user_id,
        display_name: session.display_name,
        login: session.login,
        tenant_type: session.tenant_type,
        perms: session.perms,
        is_root: session.is_root,
        ...(session.impersonado_por_nome
          ? { impersonado_por_nome: session.impersonado_por_nome }
          : {}),
      },
    });
  };
}
