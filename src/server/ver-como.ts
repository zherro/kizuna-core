/**
 * Ver como usuário (impersonação só leitura para suporte root).
 * Regras puras — sem imports Node nem next/headers: o proxy (edge) importa este arquivo.
 */
import type { SessionPayload } from './auth';

/** Cookie que guarda a sessão original do root durante a impersonação. */
export const VER_COMO_COOKIE_ROOT = 'session_root';

/** Validade da sessão impersonada (sem renovação). */
export const VER_COMO_TTL = '30m';

/** Únicas escritas permitidas enquanto impersonando. */
export const VER_COMO_ALLOWLIST: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'POST', path: '/api/admin/ver-como/sair' },
  { method: 'POST', path: '/api/auth/logout' },
];

const METODOS_LEITURA = new Set(['GET', 'HEAD', 'OPTIONS']);

export function ehImpersonada(
  s: Pick<SessionPayload, 'impersonado_por'> | null | undefined
): boolean {
  return Boolean(s?.impersonado_por);
}

/** true quando a requisição é escrita e não está na allowlist (path exato, sem barra final). */
export function verComoBloqueia(method: string, pathname: string): boolean {
  const m = method.toUpperCase();
  if (METODOS_LEITURA.has(m)) return false;
  return !VER_COMO_ALLOWLIST.some((r) => r.method === m && r.path === pathname);
}

export function mensagemSoLeitura(displayName: string | undefined): string {
  const nome = displayName?.trim() || 'este usuário';
  return `Modo só leitura: você está vendo como ${nome}. Nada foi salvo.`;
}
