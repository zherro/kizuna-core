/**
 * Ver como usuário (impersonação só leitura para suporte root) — rotas de entrar e sair.
 * O app só monta rotas finas:
 * - src/app/api/admin/ver-como/route.ts      → `export const POST = createVerComoInicioHandler()`
 * - src/app/api/admin/ver-como/sair/route.ts → `export const POST = createVerComoSairHandler()`
 * O logout (`createLogoutHandler`) usa `restaurarRoot` quando a sessão é impersonada.
 *
 * O bloqueio de escrita e a volta automática ao root quando a visão expira ficam no proxy.
 */

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import type { PermissionMap } from '../types/auth';
import {
  SESSION_COOKIE_NAME,
  getDisplayNameFromEmail,
  sessionCookieOptions,
  signSession,
  verifySession,
  type SessionPayload,
} from './auth';
import { trustedClientIp } from './client-ip';
import { serviceRpc } from './service-db';
import { VER_COMO_COOKIE_ROOT, VER_COMO_TTL, ehImpersonada } from './ver-como';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MSG_SO_ROOT = 'Só root pode ver como outro usuário.';
const MSG_CONTA_INVALIDA = 'Conta inválida.';
const MSG_FALHOU = 'Não foi possível ver como este usuário agora.';
const MSG_VOLTOU = 'Você voltou para a sua conta.';
/** Recusas do `fn_auth__ver_como_inicio` (sql/0123) que podem chegar ao usuário como vieram. */
const RECUSAS_DO_BANCO = new Set([
  'Só root pode ver como outro usuário.',
  'Não dá para ver como você mesmo.',
  'Não dá para ver como outro root.',
  'Conta não encontrada ou bloqueada.',
]);
const MSG_ROOT_INVALIDO = 'Sua sessão de root não vale mais. Entre de novo.';
const MSG_NAO_IMPERSONANDO = 'Você não está vendo como outro usuário.';

/** `session_root`: mesmas opções do cookie de sessão (sem maxAge — vale enquanto o navegador). */
function rootCookieOptions(token: string) {
  return { ...sessionCookieOptions(token), name: VER_COMO_COOKIE_ROOT };
}

function apagar(response: NextResponse, name: string) {
  response.cookies.set({ ...sessionCookieOptions(''), name, maxAge: 0 });
}

async function lerCookie(name: string): Promise<string | null> {
  const ck = await cookies();
  return ck.get(name)?.value ?? null;
}

/** `POST { user_id }` — root passa a ver o painel como o usuário alvo, só leitura, por 30 min. */
export function createVerComoInicioHandler() {
  return async function handleVerComoInicio(request: Request): Promise<Response> {
    const rootToken = await lerCookie(SESSION_COOKIE_NAME);
    const root = rootToken ? verifySession(rootToken) : null;
    if (!rootToken || !root || root.is_root !== true || ehImpersonada(root)) {
      return NextResponse.json({ message: MSG_SO_ROOT }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { user_id?: unknown } | null;
    const alvo = typeof body?.user_id === 'string' ? body.user_id.trim() : '';
    if (!UUID_RE.test(alvo)) {
      return NextResponse.json({ message: MSG_CONTA_INVALIDA }, { status: 400 });
    }

    let res: Response;
    try {
      res = await serviceRpc(
        'fn_auth__ver_como_inicio',
        {
          p_root: root.user_id,
          p_alvo: alvo,
          p_ip: trustedClientIp(request) || null,
          p_user_agent: request.headers.get('user-agent'),
        },
        'auth'
      );
    } catch (error) {
      console.error('[ver-como.inicio] rpc_failed', {
        root: root.user_id,
        alvo,
        error: error instanceof Error ? error.message : String(error),
      });
      return NextResponse.json({ message: MSG_FALHOU }, { status: 503 });
    }

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      // Recusas do banco (ERRCODE 42501 → 403) já vêm com a frase para o usuário — só as da 0123;
      // qualquer outro 403 (ex.: "permission denied for function …") vira a mensagem genérica.
      const recusa =
        res.status === 403 &&
        typeof data?.message === 'string' &&
        RECUSAS_DO_BANCO.has(data.message)
          ? data.message
          : null;
      const message = recusa ?? MSG_FALHOU;
      if (!recusa) {
        console.error('[ver-como.inicio] rpc_error', { status: res.status, data });
      }
      return NextResponse.json({ message }, { status: 403 });
    }

    const userId = data?.user_uid as string | undefined;
    const tenantId = data?.tenant_uid as string | undefined;
    const logId = data?.log_id as string | undefined;
    if (!userId || !tenantId || !logId) {
      console.error('[ver-como.inicio] missing_identity_fields', {
        keys: data ? Object.keys(data) : [],
      });
      return NextResponse.json({ message: MSG_FALHOU }, { status: 403 });
    }

    const login = (data?.login as string | undefined) ?? '';
    const token = signSession(
      {
        user_id: userId,
        tenant_id: tenantId,
        tenant_type: data?.tenant_type as string | undefined,
        perms: data?.perms as PermissionMap | undefined,
        is_root: false,
        login,
        display_name: getDisplayNameFromEmail(login),
        impersonado_por: root.user_id,
        impersonado_por_nome: root.display_name,
        impersonacao_log_id: logId,
      },
      VER_COMO_TTL
    );

    console.info('[ver-como.inicio] success', { root: root.user_id, alvo: userId, logId });

    const response = NextResponse.json({ redirect: '/painel' });
    // Sem maxAge no `session`: quem limita é o `exp` (30 min) do JWT. O navegador precisa
    // continuar mandando o token vencido para o proxy conseguir voltar ao root sozinho.
    response.cookies.set(sessionCookieOptions(token));
    response.cookies.set(rootCookieOptions(rootToken));
    return response;
  };
}

/** Carimba o fim da visão no log. Nunca derruba a resposta: erro só vira aviso. */
async function fecharLog(logId: string | undefined, motivo: 'sair' | 'logout') {
  if (!logId) return;
  try {
    const res = await serviceRpc(
      'fn_auth__ver_como_fim',
      { p_log_id: logId, p_motivo: motivo },
      'auth'
    );
    if (!res.ok) console.warn(`[ver-como] fn_auth__ver_como_fim respondeu ${res.status}.`);
  } catch (error) {
    console.warn('[ver-como] falha ao encerrar o log do ver como usuário:', error);
  }
}

/**
 * Volta da sessão impersonada para a do root guardada em `session_root`.
 * `{ ok: false }` quando a sessão atual não é impersonada (quem chama segue o fluxo normal).
 * `session_root` inválido, vencido, não-root ou de outro root → apaga os dois cookies e manda
 * para `/login`.
 */
export async function restaurarRoot(
  _request: Request,
  motivo: 'sair' | 'logout'
): Promise<{ ok: true; response: NextResponse } | { ok: false }> {
  const token = await lerCookie(SESSION_COOKIE_NAME);
  const session: SessionPayload | null = token ? verifySession(token) : null;
  if (!session || !ehImpersonada(session)) return { ok: false };

  const rootToken = await lerCookie(VER_COMO_COOKIE_ROOT);
  const root = rootToken ? verifySession(rootToken) : null;
  const rootValido =
    rootToken &&
    root &&
    root.is_root === true &&
    !ehImpersonada(root) &&
    root.user_id === session.impersonado_por;

  await fecharLog(session.impersonacao_log_id, motivo);

  if (!rootValido) {
    console.warn('[ver-como] session_root inválido — encerrando as duas sessões', {
      alvo: session.user_id,
      motivo,
    });
    const response = NextResponse.json({ message: MSG_ROOT_INVALIDO, redirect: '/login' });
    apagar(response, SESSION_COOKIE_NAME);
    apagar(response, VER_COMO_COOKIE_ROOT);
    return { ok: true, response };
  }

  const response = NextResponse.json({
    message: MSG_VOLTOU,
    redirect: `/painel/administracao/usuarios/${session.user_id}`,
  });
  response.cookies.set(sessionCookieOptions(rootToken));
  apagar(response, VER_COMO_COOKIE_ROOT);
  return { ok: true, response };
}

/** `POST` — encerra a visão e volta para a conta do root, na ficha do usuário que via. */
export function createVerComoSairHandler() {
  return async function handleVerComoSair(request: Request): Promise<Response> {
    const result = await restaurarRoot(request, 'sair');
    if (!result.ok) {
      return NextResponse.json({ message: MSG_NAO_IMPERSONANDO }, { status: 400 });
    }
    return result.response;
  };
}
