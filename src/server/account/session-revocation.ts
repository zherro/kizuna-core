import { serviceRpc, serviceTable } from '../service-db';

/**
 * A sessão é um JWT de 7 dias: sozinha ela não "sabe" que a conta foi excluída ou bloqueada, nem
 * que as permissões mudaram. Este checker compara o token com o estado da conta no banco
 * (`auth.fn_auth__session_status`, `sql/0122`): `is_active`, `sessions_revoked_at` (contra o `iat`)
 * e `perms_changed_at` (contra o `pv` do token — quando as permissões foram lidas — ou o `iat`).
 * Cache por usuário (padrão 5 s) — no máximo 1 consulta por usuário a cada TTL, por instância.
 *
 * Falha na consulta: vale o ÚLTIMO estado conhecido do usuário, se tiver no máximo `maxStaleMs`
 * (padrão 10 min) — quem já se sabia bloqueado/revogado continua fora mesmo com o banco caído. Sem
 * estado conhecido, deixa passar (fail-open) e avisa no log: falhar fechado faria o proxy apagar o
 * cookie de TODO mundo num soluço do PostgREST (todos deslogados), e com o banco fora o app também
 * não serve dado nenhum (avaliação de segurança, #20).
 *
 * Logout: `revokeSessionToken` põe a sessão (usuário + `iat`) numa lista em memória do processo
 * até o `exp` do token — o proxy passa a tratá-la como revogada na hora, sem ir ao banco. Para
 * sobreviver a restart/deploy, `persistSessionRevocation` grava a mesma sessão no banco
 * (`auth.sessao_encerrada`, migration 0076 do app) e `fn_auth__session_status` devolve os `iat`
 * encerrados (`encerradas`), que o checker confere junto com o resto.
 */
export type UserStatus = {
  isActive: boolean;
  sessionsRevokedAt: string | null;
  /** Última mudança de permissões que vale para este usuário (dele ou global). */
  permsChangedAt?: string | null;
  /** `iat` (segundos) das sessões encerradas no logout e ainda dentro da validade. */
  revokedIats?: number[];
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
  /** Até quanto tempo o último estado conhecido vale quando a consulta falha. Padrão 10 min. */
  maxStaleMs?: number;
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

// ---- Sessões encerradas no logout (lista em memória do processo, no globalThis) ----

const REVOKED_KEY = Symbol.for('kizuna.revokedSessions');
type GlobalWithRevoked = typeof globalThis & { [REVOKED_KEY]?: Map<string, number> };
/** Teto da lista: cada entrada exige uma sessão válida, mas não deixamos crescer sem limite. */
const MAX_REVOKED_SESSIONS = 50_000;
/** Token sem `exp` (não deveria existir): fica na lista pelo prazo padrão da sessão. */
const FALLBACK_SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

function revokedSessions(): Map<string, number> {
  const g = globalThis as GlobalWithRevoked;
  if (!g[REVOKED_KEY]) g[REVOKED_KEY] = new Map();
  return g[REVOKED_KEY]!;
}

function sessionKey(userId: string, issuedAtSec: number): string {
  return `${userId}:${Math.floor(issuedAtSec)}`;
}

/**
 * Encerra UMA sessão (a do logout) neste processo: o token com este usuário + `iat` passa a valer
 * como revogado até `expSec`. As outras sessões do usuário (outros aparelhos) seguem valendo.
 */
export function revokeSessionToken(
  userId: string,
  issuedAtSec: number,
  expSec?: number,
  nowMs: number = Date.now()
): void {
  if (!userId || !Number.isFinite(issuedAtSec)) return;
  const list = revokedSessions();
  const until =
    typeof expSec === 'number' && Number.isFinite(expSec)
      ? expSec * 1000
      : nowMs + FALLBACK_SESSION_LIFETIME_MS;
  if (until <= nowMs) return;
  if (list.size >= MAX_REVOKED_SESSIONS) {
    for (const [key, exp] of list) if (exp <= nowMs) list.delete(key);
    // Ainda cheia: sai a mais antiga (a Map guarda a ordem de inserção).
    while (list.size >= MAX_REVOKED_SESSIONS) {
      const oldest = list.keys().next().value;
      if (oldest === undefined) break;
      list.delete(oldest);
    }
  }
  list.set(sessionKey(userId, issuedAtSec), until);
}

/**
 * Grava no banco a sessão encerrada no logout (vale depois de restart/deploy e em outras
 * instâncias). Melhor esforço: falhou, fica a lista em memória e o log.
 */
export async function persistSessionRevocation(
  userId: string,
  issuedAtSec: number,
  expSec?: number,
  nowMs: number = Date.now()
): Promise<void> {
  if (!userId || !Number.isFinite(issuedAtSec)) return;
  const untilMs =
    typeof expSec === 'number' && Number.isFinite(expSec)
      ? expSec * 1000
      : nowMs + FALLBACK_SESSION_LIFETIME_MS;
  if (untilMs <= nowMs) return;
  try {
    const res = await serviceRpc(
      'fn_auth__sessao_encerrar',
      {
        p_user: userId,
        p_iat: Math.floor(issuedAtSec),
        p_ate: new Date(untilMs).toISOString(),
      },
      'auth'
    );
    if (!res.ok && res.status !== 404) {
      console.warn('[session-revocation] não gravou o logout no banco:', res.status);
    }
  } catch (err) {
    console.warn(
      '[session-revocation] não gravou o logout no banco:',
      err instanceof Error ? err.message : String(err)
    );
  }
  forgetSessionStatus(userId);
}

/** `true` quando esta sessão (usuário + `iat`) foi encerrada no logout e o token ainda não venceu. */
export function isSessionTokenRevoked(
  userId: string,
  issuedAtSec: number,
  nowMs: number = Date.now()
): boolean {
  const list = revokedSessions();
  const key = sessionKey(userId, issuedAtSec);
  const until = list.get(key);
  if (until === undefined) return false;
  if (until <= nowMs) {
    list.delete(key);
    return false;
  }
  return true;
}

export const DEFAULT_SESSION_STATUS_TTL_MS = 5_000;
export const DEFAULT_SESSION_STATUS_MAX_STALE_MS = 10 * 60_000;

/** Um aviso por minuto no máximo — o banco caído não pode inundar o log. */
let lastFailOpenWarnAt = 0;
function warnFailOpen(err: unknown, nowMs: number): void {
  if (nowMs - lastFailOpenWarnAt < 60_000) return;
  lastFailOpenWarnAt = nowMs;
  console.warn(
    '[session-revocation] consulta do estado da sessão falhou; sem estado conhecido, deixando passar:',
    err instanceof Error ? err.message : String(err)
  );
}

export function createSessionRevocationChecker({
  fetchStatus,
  ttlMs = DEFAULT_SESSION_STATUS_TTL_MS,
  maxStaleMs = DEFAULT_SESSION_STATUS_MAX_STALE_MS,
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
    } catch (err) {
      // Último estado conhecido, se recente: quem estava bloqueado/revogado continua fora.
      const known = cache.get(userId);
      if (known && now() - known.at < maxStaleMs) return known.status;
      warnFailOpen(err, now());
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
    if (isSessionTokenRevoked(userId, issuedAtSec, now())) return 'revoked';
    const status = await statusOf(userId, opts.touch ?? true);
    if (status === undefined) return 'ok';
    if (status === null || !status.isActive) return 'revoked';
    if (status.revokedIats?.includes(Math.floor(issuedAtSec))) return 'revoked';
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
  encerradas?: unknown;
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
        revokedIats: Array.isArray(row.encerradas)
          ? row.encerradas.map(Number).filter((n) => Number.isFinite(n))
          : [],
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
