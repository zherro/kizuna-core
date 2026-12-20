import jwt from 'jsonwebtoken';
import type { SignOptions } from 'jsonwebtoken';
import { cookies } from 'next/headers';
import type { PermissionMap } from '../types/auth';

export const SESSION_COOKIE_NAME = 'session';

export type SessionPayload = {
  user_id: string;
  tenant_id: string;
  tenant_type?: string;
  perms?: PermissionMap;
  role?: string;
  login?: string;
  display_name?: string;
  is_root?: boolean;
  /** Emissão do JWT (segundos) — gravado pelo jsonwebtoken; usado para "login recente". */
  iat?: number;
  /** Ver como usuário: user_id do root que iniciou a sessão impersonada. */
  impersonado_por?: string;
  impersonado_por_nome?: string;
  impersonacao_log_id?: string;
};

function getJwtSecret(): string {
  const secret = process.env.PGRST_JWT_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('Missing JWT secret env (PGRST_JWT_SECRET ou JWT_SECRET).');
  }
  return secret;
}

export function signSession(
  payload: SessionPayload,
  expiresIn: SignOptions['expiresIn'] = '7d'
): string {
  if (!payload?.tenant_id) {
    throw new Error('Missing tenant_id in session payload.');
  }

  const withRole: SessionPayload = { ...payload, role: 'auth_user' };
  const signOptions: SignOptions = {
    algorithm: 'HS256',
    expiresIn,
  };

  return jwt.sign(withRole, getJwtSecret(), signOptions);
}

/** Opções do cookie de sessão — única fonte, usada por todo fluxo que emite sessão. */
export function sessionCookieOptions(token: string) {
  return {
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
  };
}

export function verifySession(token: string): SessionPayload | null {
  try {
    // Algoritmo fixo: só HS256 (o que a gente assina) — nada de `none`/troca de algoritmo.
    return jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as SessionPayload;
  } catch {
    return null;
  }
}

export async function getTokenFromCookies(): Promise<string | null> {
  const ck = await cookies();
  return ck.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getAuthHeaderFromCookies(): Promise<string | null> {
  const token = await getTokenFromCookies();
  return token ? `Bearer ${token}` : null;
}

const SERVICE_TOKEN_TTL_SECONDS = 300;
/** Troca o token um pouco antes de vencer, para nenhuma requisição sair com um expirado. */
const SERVICE_TOKEN_RENEW_SECONDS = 60;

let serviceTokenCache: { token: string; secret: string; exp: number } | null = null;

function signServiceToken(secret: string): string {
  const now = Math.floor(Date.now() / 1000);
  if (
    !serviceTokenCache ||
    serviceTokenCache.secret !== secret ||
    serviceTokenCache.exp - now <= SERVICE_TOKEN_RENEW_SECONDS
  ) {
    const exp = now + SERVICE_TOKEN_TTL_SECONDS;
    const token = jwt.sign({ role: 'service_role', iat: now, exp }, secret, { algorithm: 'HS256' });
    serviceTokenCache = { token, secret, exp };
  }
  return serviceTokenCache.token;
}

/**
 * `Authorization` do papel `service_role` (só servidor). O próprio app assina um token curto
 * com o segredo do PostgREST; `POSTGREST_SERVICE_TOKEN` fixo, se existir, tem prioridade.
 */
export function getServiceAuthHeader(): string | null {
  const fixed = process.env.POSTGREST_SERVICE_TOKEN || process.env.POSTGREST_SERVICE_JWT;
  if (fixed) return `Bearer ${fixed}`;

  const secret = process.env.PGRST_JWT_SECRET || process.env.JWT_SECRET;
  return secret ? `Bearer ${signServiceToken(secret)}` : null;
}

export async function getSession(): Promise<SessionPayload | null> {
  const token = await getTokenFromCookies();
  return token ? verifySession(token) : null;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return 'invalid-email';
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function getDisplayNameFromEmail(email: string): string {
  const localPart = email.split('@')[0] ?? 'Usuario';
  const normalized = localPart.replace(/[._-]+/g, ' ').trim();
  if (!normalized) return 'Usuario';
  return normalized
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isValidEmail(email: string): boolean {
  return /^\S+@\S+\.\S+$/.test(email);
}

export function getDisplayName(name: string, email: string): string {
  if (name.trim()) return name.trim();
  const localPart = email.split('@')[0] ?? 'Usuario';
  return localPart
    .replace(/[._-]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isConfigError(message: string): boolean {
  return message.includes('Missing JWT secret env');
}
