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
 * o usuário do JWT da sessão (role `auth_user`).
 */

import { NextResponse } from 'next/server';
import { getSession } from './auth';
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

    const res = await pgrstRpc(
      'fun_auth__set_password',
      { p_new: password, p_current: current || null },
      { schema: 'auth' }
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      return NextResponse.json({ message: 'Não foi possível salvar a senha agora.' }, { status: 500 });
    }
    if (data?.ok !== true) {
      const reason = String(data?.reason ?? '');
      if (reason === 'current_invalid') recordLoginFailure(lockKey);
      const err = REASONS[reason] ?? { status: 400, message: 'Não foi possível salvar a senha.' };
      return NextResponse.json({ message: err.message, reason }, { status: err.status });
    }
    clearLoginFailures(lockKey);
    return NextResponse.json({
      message: data.created === true ? 'Senha criada.' : 'Senha trocada.',
      created: data.created === true,
    });
  }

  return { GET, POST };
}
