/**
 * Criar ou trocar a senha da conta LOGADA — para contas que nasceram sem senha (celular, Google,
 * cadastro de empresa) e para quem quer trocar. Diferente de "esqueci a senha" (link por e-mail,
 * `password-reset.ts`), aqui a pessoa já está com a sessão aberta.
 *
 * O projeto liga assim:
 * - src/app/api/auth/password/route.ts →
 *   `const h = createSetPasswordHandler(pgrstRpc); export const GET = h.GET; export const POST = h.POST;`
 *
 * GET  → `{ hasPassword: boolean }`
 * POST `{ password, currentPassword? }` → `{ message, created }`. Conta COM senha exige a atual.
 *
 * Depende de `auth.fun_auth__has_password` / `auth.fun_auth__set_password` (sql/0121), que leem
 * o usuário do JWT da sessão (role `auth_user`). Desde a 0066 do app a troca marca
 * `sessions_revoked_at` (as outras sessões caem) e devolve `revoked_at`; aqui a sessão de quem
 * trocou é reemitida (`reissuedSessionToken`) para ela seguir logada.
 */

import { NextResponse } from 'next/server';
import { getSession, sessionCookieOptions, signSession, type SessionPayload } from './auth';
import { forgetSessionStatus } from './account/session-revocation';
import { checkRateLimit } from './ai/rate-limit';
import { trustedClientIp } from './client-ip';
import { checkLockout, clearLoginFailures, recordLoginFailure } from './login-lockout';

type PgrstRpc = (name: string, payload: any, opts?: any) => Promise<Response>;

export type SetPasswordRequestBody = { password?: string; currentPassword?: string };

/**
 * Mínimo para senha NOVA — cadastro, troca e "redefinir senha" usam este mesmo valor. O login NÃO
 * cobra mínimo: quem criou senha de 6 ou 7 caracteres antes da mudança (8 desde 12/2026) continua
 * entrando normalmente.
 */
export const MIN_PASSWORD_LENGTH = 8;

export const PASSWORD_TOO_SHORT_MESSAGE = `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`;

const REASONS: Record<string, { status: number; message: string }> = {
  no_session: { status: 401, message: 'Entre na sua conta.' },
  too_short: {
    status: 400,
    message: PASSWORD_TOO_SHORT_MESSAGE,
  },
  current_required: { status: 400, message: 'Informe a senha atual.' },
  current_invalid: { status: 400, message: 'A senha atual não confere.' },
};

/**
 * Freio da troca de senha: com uma sessão roubada dá para chutar a senha atual. Conta TODA
 * tentativa que chega ao banco — 5 por conta e 10 por IP a cada 15 min (quem troca de verdade
 * acerta na 1ª ou 2ª). Em memória do processo, como o resto dos limites de auth.
 */
export const SET_PASSWORD_WINDOW_MS = 15 * 60_000;
export const SET_PASSWORD_MAX_PER_USER = 5;
export const SET_PASSWORD_MAX_PER_IP = 10;

const TOO_MANY = 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';

/**
 * Sessão nova para quem acabou de trocar a senha: o banco marcou `sessions_revoked_at` (as outras
 * sessões caem), então o token atual também cairia. Mesmo conteúdo, `iat` novo e o MESMO `exp`
 * (a troca não estica a sessão). `iat` nunca antes do segundo da revogação (relógio do banco
 * adiantado em relação ao do app): o checker só derruba `iat * 1000 < sessions_revoked_at`.
 */
export function reissuedSessionToken(
  session: SessionPayload & { exp?: number },
  revokedAtSec: number | null,
  nowMs: number = Date.now()
): string {
  const nowSec = Math.floor(nowMs / 1000);
  const iat = Math.max(nowSec, revokedAtSec ?? 0);
  const payload: SessionPayload & { exp?: number } = { ...session, iat };
  const exp = typeof session.exp === 'number' ? session.exp : null;
  delete payload.exp;
  // Sem `exp` (não deveria acontecer) vale o padrão do signSession (7 dias).
  return exp && exp > iat ? signSession(payload, exp - iat) : signSession(payload);
}

export function createSetPasswordHandler(pgrstRpc: PgrstRpc) {
  async function GET(): Promise<Response> {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: 'Entre na sua conta.' }, { status: 401 });
    const res = await pgrstRpc('fun_auth__has_password', {}, { schema: 'auth' });
    if (!res.ok) {
      return NextResponse.json({ message: 'Não foi possível consultar agora.' }, { status: 500 });
    }
    return NextResponse.json({ hasPassword: (await res.json().catch(() => false)) === true });
  }

  async function POST(request: Request): Promise<Response> {
    const session = await getSession();
    if (!session) return NextResponse.json({ message: 'Entre na sua conta.' }, { status: 401 });

    const body = (await request.json().catch(() => null)) as SetPasswordRequestBody | null;
    const password = typeof body?.password === 'string' ? body.password : '';
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    if (password.length < MIN_PASSWORD_LENGTH) {
      return NextResponse.json(REASONS.too_short!, { status: 400 });
    }

    // Senha atual errada repetida trava como no login (mesma contagem por conta).
    const lockKey = `set-password:${session.user_id}`;
    const lock = checkLockout(lockKey);
    if (lock.locked) {
      return NextResponse.json(
        { message: 'Muitas tentativas. Aguarde antes de tentar de novo.' },
        { status: 429, headers: { 'Retry-After': String(lock.retryAfterSec) } }
      );
    }
    const ip = trustedClientIp(request) || 'unknown';
    const userOk = checkRateLimit(
      `auth:set-password:user:${session.user_id}`,
      SET_PASSWORD_MAX_PER_USER,
      SET_PASSWORD_WINDOW_MS
    );
    const ipOk =
      userOk &&
      checkRateLimit(`auth:set-password:ip:${ip}`, SET_PASSWORD_MAX_PER_IP, SET_PASSWORD_WINDOW_MS);
    if (!userOk || !ipOk) {
      console.warn('[auth.set_password] rate_limit', { user: session.user_id, ip });
      return NextResponse.json(
        { message: TOO_MANY },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(SET_PASSWORD_WINDOW_MS / 1000)) },
        }
      );
    }

    const res = await pgrstRpc(
      'fun_auth__set_password',
      { p_new: password, p_current: current || null },
      { schema: 'auth' }
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      return NextResponse.json(
        { message: 'Não foi possível salvar a senha agora.' },
        { status: 500 }
      );
    }
    if (data?.ok !== true) {
      const reason = String(data?.reason ?? '');
      if (reason === 'current_invalid') recordLoginFailure(lockKey);
      const err = REASONS[reason] ?? { status: 400, message: 'Não foi possível salvar a senha.' };
      return NextResponse.json({ message: err.message, reason }, { status: err.status });
    }
    clearLoginFailures(lockKey);
    // As outras sessões desta conta caem (sessions_revoked_at, migration 0066): esquece o estado
    // em cache para valer já nesta instância e reemite a sessão de quem trocou, que segue logado.
    forgetSessionStatus(session.user_id);
    const revokedAtSec =
      typeof data.revoked_at === 'number' && Number.isFinite(data.revoked_at)
        ? Math.floor(data.revoked_at)
        : null;
    const response = NextResponse.json({
      message: data.created === true ? 'Senha criada.' : 'Senha trocada.',
      created: data.created === true,
    });
    try {
      response.cookies.set(sessionCookieOptions(reissuedSessionToken(session, revokedAtSec)));
    } catch (error) {
      // Sem segredo de JWT não há como reemitir: a senha já foi trocada; a pessoa entra de novo.
      console.error('[auth.set_password] reissue_failed', error);
    }
    return response;
  }

  return { GET, POST };
}
