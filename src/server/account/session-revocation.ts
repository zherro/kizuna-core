import { serviceRpc, serviceTable } from '../service-db';

/**
 * A sessão é um JWT de 7 dias: sozinha ela não "sabe" que a conta foi excluída ou bloqueada, nem
 * que as permissões mudaram. Este checker compara o token com o estado da conta no banco
 * (`auth.fn_auth__session_status`, `sql/0122`): `is_active`, `sessions_revoked_at` (contra o `iat`)
 * e `perms_changed_at` (contra o `pv` do token — quando as permissões foram lidas — ou o `iat`).
 * Cache por usuário (padrão 5 s) — no máximo 1 consulta por usuário a cada TTL, por instância.
 * Falha na consulta = fail-open: instabilidade do banco não desloga ninguém.
 */
export type UserStatus = {
  isActive: boolean;
  sessionsRevokedAt: string | null;
  /** Última mudança de permissões que vale para este usuário (dele ou global). */
  permsChangedAt?: string | null;
} | null;

/** `ok`: segue · `revoked`: derruba a sessão · `refresh`: relê as permissões e reemite o cookie. */
export type SessionState = 'ok' | 'revoked' | 'refresh';

/**
 * `touch: false` = consulta sem registrar o "último acesso" (`last_seen_at`) — usado na sessão do
 * "ver como usuário" (`sql/0123`), que não pode contar como acesso do alvo.
 */
export type StatusFetchOptions = { touch?: boolean };

type Options = {
  fetchStatus: (userId: string, opts?: StatusFetchOptions) => Promise<UserStatus>;
  ttlMs?: number;
  now?: () => number;
};

type CacheEntry = { at: number; status: UserStatus };

// O cache fica no globalThis: o proxy e as rotas de API do mesmo processo enxergam o mesmo mapa,
// então `forgetSessionStatus` (chamado por quem bloqueia uma conta) vale na hora nesta instância.
const GLOBAL_KEY = Symbol.for('kizuna.sessionStatusCaches');
type GlobalWithCaches = typeof globalThis & { [GLOBAL_KEY]?: Set<Map<string, CacheEntry>> };

function registry(): Set<Map<string, CacheEntry>> {
  const g = globalThis as GlobalWithCaches;
  if (!g[GLOBAL_KEY]) g[GLOBAL_KEY] = new Set();
  return g[GLOBAL_KEY]!;
}

/**
 * Esquece o estado em cache de um usuário (todas as instâncias de checker deste processo): a
 * próxima requisição dele consulta o banco. Chame depois de bloquear/desbloquear/mudar permissões.
 * Em mais de uma instância do servidor, as outras pegam a mudança no fim do TTL.
 */
export function forgetSessionStatus(userId: string): void {
  for (const cache of registry()) cache.delete(userId);
}

export const DEFAULT_SESSION_STATUS_TTL_MS = 5_000;

export function createSessionRevocationChecker({
  fetchStatus,
  ttlMs = DEFAULT_SESSION_STATUS_TTL_MS,
  now = Date.now,
}: Options) {
  const cache = new Map<string, CacheEntry>();
  registry().add(cache);
  // Uma página dispara várias requisições ao mesmo tempo: com o cache vazio, todas esperam a
  // mesma consulta em vez de cada uma ir ao banco.
  const inFlight = new Map<string, Promise<UserStatus | undefined>>();

  async function load(userId: string, touch: boolean): Promise<UserStatus | undefined> {
    try {
      const status = await fetchStatus(userId, { touch });
      cache.set(userId, { at: now(), status });
      return status;
    } catch {
      return undefined;
    } finally {
      inFlight.delete(userId);
    }
  }

  /** `undefined` = não deu para consultar agora. */
  function statusOf(userId: string, touch: boolean): Promise<UserStatus | undefined> {
    const hit = cache.get(userId);
    if (hit && now() - hit.at < ttlMs) return Promise.resolve(hit.status);
    let pending = inFlight.get(userId);
    if (!pending) {
      pending = load(userId, touch);
      inFlight.set(userId, pending);
    }
    return pending;
  }

  async function stateOf(
    userId: string,
    issuedAtSec: number,
    permsLoadedAtSec: number = issuedAtSec,
    opts: StatusFetchOptions = {}
  ): Promise<SessionState> {
    const status = await statusOf(userId, opts.touch ?? true);
    if (status === undefined) return 'ok';
    if (status === null || !status.isActive) return 'revoked';
    if (status.sessionsRevokedAt && issuedAtSec * 1000 < Date.parse(status.sessionsRevokedAt)) {
      return 'revoked';
    }
    if (status.permsChangedAt && permsLoadedAtSec * 1000 < Date.parse(status.permsChangedAt)) {
      return 'refresh';
    }
    return 'ok';
  }

  return {
    stateOf,
    async isRevoked(userId: string, issuedAtSec: number): Promise<boolean> {
      return (await stateOf(userId, issuedAtSec)) === 'revoked';
    },
    /** Esquece o cache deste checker para o usuário (ex.: depois de reemitir a sessão). */
    forget(userId: string) {
      cache.delete(userId);
    },
  };
}

type UserStatusRow = { is_active: boolean | null; sessions_revoked_at: string | null };
type SessionStatusJson = {
  is_active?: boolean | null;
  sessions_revoked_at?: string | null;
  perms_changed_at?: string | null;
} | null;

let rpcMissing = false;

export async function fetchUserStatusViaService(
  userId: string,
  opts?: StatusFetchOptions
): Promise<UserStatus> {
  // `sql/0122`: uma RPC traz bloqueio + revogação + "as permissões mudaram". Banco sem a 0122 cai
  // na leitura antiga da tabela (sem o refresh de permissões). `p_touch` é da 0123.
  if (!rpcMissing) {
    const res = await serviceRpc(
      'fn_auth__session_status',
      { p_user: userId, p_touch: opts?.touch ?? true },
      'auth'
    );
    if (res.ok) {
      const row = (await res.json()) as SessionStatusJson;
      if (!row) return null;
      return {
        isActive: row.is_active === true,
        sessionsRevokedAt: row.sessions_revoked_at ?? null,
        permsChangedAt: row.perms_changed_at ?? null,
      };
    }
    if (res.status !== 404) throw new Error(`session_status ${res.status}`);
    rpcMissing = true;
  }
  const res = await serviceTable(
    `/users?select=is_active,sessions_revoked_at&uid=eq.${userId}&limit=1`,
    { schema: 'auth' }
  );
  if (!res.ok) throw new Error(`users ${res.status}`);
  const [row] = (await res.json()) as UserStatusRow[];
  if (!row) return null;
  return { isActive: row.is_active === true, sessionsRevokedAt: row.sessions_revoked_at };
}

/** Resposta de `auth.fn_auth__session_refresh`: o que muda na sessão. `null` = derrubar. */
export type RefreshedClaims = {
  tenant_type?: string | null;
  is_root?: boolean;
  perms?: Record<string, Record<string, boolean>>;
} | null;

export async function fetchRefreshedClaimsViaService(
  userId: string,
  tenantId: string
): Promise<RefreshedClaims> {
  const res = await serviceRpc(
    'fn_auth__session_refresh',
    { p_user: userId, p_tenant: tenantId },
    'auth'
  );
  if (!res.ok) throw new Error(`session_refresh ${res.status}`);
  return (await res.json()) as RefreshedClaims;
}
