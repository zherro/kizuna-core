import { NextResponse, type NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { checkKizunaEnv, type MissingEnv } from '../lib/env-guard';
import { hasServiceAccess } from './service-db';
import type { SessionPayload } from './auth';
import {
  createSessionRevocationChecker,
  DEFAULT_SESSION_STATUS_TTL_MS,
  fetchRefreshedClaimsViaService,
  fetchUserStatusViaService,
  type SessionState,
} from './account/session-revocation';

/**
 * Options for {@link createKizunaProxy}. Every field has a sensible default — a
 * project only overrides what differs from the standard `/painel` + `/login` shape.
 */
export type KizunaProxyOptions = {
  /** Path prefixes that require a valid session; unauthenticated hits redirect to `loginPath`. */
  protectedPrefixes?: string[];
  /** Auth-screen paths; an already-authenticated hit redirects to `panelPath`. */
  authPages?: string[];
  /** Where to send an unauthenticated request for a protected path. */
  loginPath?: string;
  /** Where to send an authenticated request that lands on an auth page. */
  panelPath?: string;
  /** Session cookie name (defaults to `session`, matching the core auth handlers). */
  sessionCookie?: string;
  /**
   * Trava do projeto que roda depois da sessão conferida (e com as permissões já relidas, se
   * mudaram): recebe a sessão válida e devolve uma resposta para barrar (redirect/403) ou nada para
   * seguir. Só é chamada com sessão válida. Ex.: módulo desligado para o tipo de conta.
   */
  guard?: (
    request: NextRequest,
    session: ProxySession
  ) => NextResponse | null | undefined | Promise<NextResponse | null | undefined>;
};

/** Sessão decodificada que o proxy entrega ao `guard` (payload do JWT, já atualizado). */
export type ProxySession = SessionPayload & { iat: number; exp?: number; pv?: number };

function getSecret(): string {
  return process.env.PGRST_JWT_SECRET ?? process.env.JWT_SECRET ?? '';
}

// Página de bloqueio quando falta env obrigatória. Renderizada como string
// porque o proxy roda antes do render e não monta React.
function setupRequiredHtml(missing: MissingEnv[]): string {
  const rows = missing
    .map(
      (m) =>
        `<li style="border:1px solid #26262c;border-radius:10px;padding:12px 14px;background:#141417">
           <code style="font-size:14px;font-weight:700;color:#f4b8b8">${m.name}</code>
           <p style="margin:6px 0 0;font-size:13px;color:#9a9aa4;line-height:1.5">${m.hint}</p>
         </li>`
    )
    .join('');
  const envLines = missing.map((m) => `${m.name}=`).join('\n');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Configuração necessária</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
background:#0b0b0c;color:#e7e7ea;font-family:system-ui,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<main style="max-width:560px;width:100%">
<p style="font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:#8a8a94;margin:0">kizuna-core</p>
<h1 style="font-size:26px;font-weight:600;margin:10px 0 6px">Configuração necessária</h1>
<p style="color:#a8a8b2;line-height:1.6;margin-top:0">Este projeto exige <strong>PostgREST</strong> e um segredo de JWT.
Defina as variáveis abaixo em <code style="background:#1c1c20;padding:2px 6px;border-radius:4px">.env</code>
(copie de <code style="background:#1c1c20;padding:2px 6px;border-radius:4px">.env.example</code>) e recarregue.</p>
<ul style="list-style:none;padding:0;margin:20px 0 0;display:grid;gap:12px">${rows}</ul>
<pre style="margin-top:20px;background:#141417;border:1px solid #26262c;border-radius:10px;padding:14px;
font-size:13px;color:#c8c8d0;overflow-x:auto">cp .env.example .env
# preencha:
${envLines}</pre>
</main></body></html>`;
}

/** Cópia dos headers sem o cookie `name` (a página segue como deslogada nesta requisição). */
function withoutCookie(headers: Headers, name: string): Headers {
  const copy = new Headers(headers);
  const kept = (headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part && !part.startsWith(`${name}=`));
  if (kept.length > 0) copy.set('cookie', kept.join('; '));
  else copy.delete('cookie');
  return copy;
}

function withCookie(headers: Headers, name: string, value: string): Headers {
  const copy = withoutCookie(headers, name);
  const rest = copy.get('cookie');
  copy.set('cookie', rest ? `${rest}; ${name}=${value}` : `${name}=${value}`);
  return copy;
}

function decodeSession(token: string | undefined): ProxySession | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getSecret()) as Partial<ProxySession>;
    return payload.user_id ? ({ ...payload, iat: payload.iat ?? 0 } as ProxySession) : null;
  } catch {
    return null;
  }
}

// Conta excluída/bloqueada derruba sessões já emitidas (JWT de 7 dias) e permissão que mudou é
// relida na hora — ver account/session-revocation.ts. Sem token de serviço o check fica desligado.
// TTL curto (5 s): "bloquear agora" vale em segundos; é 1 consulta por chave primária por usuário
// a cada TTL, por instância.
const revocation = createSessionRevocationChecker({
  fetchStatus: fetchUserStatusViaService,
  ttlMs: Number(process.env.KIZUNA_SESSION_CHECK_TTL_MS) || DEFAULT_SESSION_STATUS_TTL_MS,
});
let warnedNoServiceAccess = false;

type ResolvedSession = {
  /** Sessão válida (com as permissões atuais) ou null. */
  session: ProxySession | null;
  /** Cookie presente mas sessão inválida/revogada. */
  stale: boolean;
  /** Token reemitido com as permissões novas (vai no cookie e nesta requisição). */
  refreshedToken?: string;
};

/**
 * Reemite o JWT com as permissões atuais, mantendo `iat`/`exp` (a sessão não ganha prazo e o
 * "login recente" continua valendo só para quem entrou de verdade). `pv` = quando as permissões
 * foram lidas (segundos, com fração). `null` = derrubar; `undefined` = não deu (segue como está).
 */
async function refreshSession(
  session: ProxySession
): Promise<{ session: ProxySession; token: string } | null | undefined> {
  try {
    const claims = await fetchRefreshedClaimsViaService(session.user_id, session.tenant_id);
    if (!claims) return null;
    const next: ProxySession = {
      ...session,
      tenant_type: claims.tenant_type ?? session.tenant_type,
      is_root: claims.is_root === true,
      perms: (claims.perms ?? {}) as ProxySession['perms'],
      pv: Date.now() / 1000,
    };
    const token = jwt.sign(next, getSecret(), { algorithm: 'HS256' });
    return { session: next, token };
  } catch {
    return undefined;
  }
}

async function resolveSession(token: string | undefined): Promise<ResolvedSession> {
  const decoded = decodeSession(token);
  if (!decoded) return { session: null, stale: Boolean(token) };
  if (!hasServiceAccess()) {
    if (!warnedNoServiceAccess) {
      console.warn('[proxy] POSTGREST_SERVICE_TOKEN ausente — revogação de sessão desligada.');
      warnedNoServiceAccess = true;
    }
    return { session: decoded, stale: false };
  }
  const state: SessionState = await revocation.stateOf(
    decoded.user_id,
    decoded.iat,
    typeof decoded.pv === 'number' ? decoded.pv : decoded.iat
  );
  if (state === 'revoked') return { session: null, stale: true };
  if (state === 'refresh') {
    const refreshed = await refreshSession(decoded);
    if (refreshed === null) return { session: null, stale: true };
    if (refreshed) {
      return { session: refreshed.session, stale: false, refreshedToken: refreshed.token };
    }
  }
  return { session: decoded, stale: false };
}

/**
 * Builds a Next.js `proxy` function (the renamed `middleware`) that gates a set of
 * protected path prefixes behind a valid JWT session cookie and bounces
 * authenticated users away from the auth screens.
 *
 * The consuming project's `src/proxy.ts` becomes a call to this plus a static
 * `export const config = { matcher: [...] }` (the matcher must stay literal in the
 * project file so Next can statically analyse it).
 */
export function createKizunaProxy(options: KizunaProxyOptions = {}) {
  const protectedPrefixes = options.protectedPrefixes ?? ['/painel'];
  const authPages = options.authPages ?? ['/login', '/registre-se'];
  const loginPath = options.loginPath ?? '/login';
  const panelPath = options.panelPath ?? '/painel';
  const sessionCookie = options.sessionCookie ?? 'session';

  return async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // TRAVA DE AMBIENTE — sem PostgREST + segredo de JWT nada roda.
    // Só deixa passar assets e o HMR do dev.
    if (!pathname.startsWith('/_next') && pathname !== '/favicon.ico') {
      const env = checkKizunaEnv();
      if (!env.ok) {
        return new NextResponse(setupRequiredHtml(env.missing), {
          status: 503,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
          },
        });
      }
    }

    const token = request.cookies.get(sessionCookie)?.value;
    const resolved = await resolveSession(token);
    const authenticated = resolved.session !== null;

    // Cookie presente mas sessão inválida/revogada: tira da requisição (esta página já renderiza
    // deslogada) e apaga no navegador. Permissões relidas: o cookie novo vai nesta requisição e na
    // resposta.
    const staleSession = resolved.stale;
    const refreshedToken = resolved.refreshedToken;

    const finish = (response: NextResponse) => {
      if (staleSession) {
        response.cookies.set({ name: sessionCookie, value: '', path: '/', maxAge: 0 });
      } else if (refreshedToken) {
        response.cookies.set({
          name: sessionCookie,
          value: refreshedToken,
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
          secure: process.env.NODE_ENV === 'production',
        });
      }
      return response;
    };
    // Só reescreve os headers da requisição quando mexeu no cookie; repassar sempre os headers
    // originais quebra o roteamento das rotas de API no Next 16 (404 em todo /api/*).
    const next = () => {
      if (staleSession) {
        return finish(
          NextResponse.next({ request: { headers: withoutCookie(request.headers, sessionCookie) } })
        );
      }
      if (refreshedToken) {
        return finish(
          NextResponse.next({
            request: { headers: withCookie(request.headers, sessionCookie, refreshedToken) },
          })
        );
      }
      return NextResponse.next();
    };

    if (authPages.some((p) => pathname.startsWith(p))) {
      if (authenticated) {
        return NextResponse.redirect(new URL(panelPath, request.url));
      }
      return next();
    }

    if (protectedPrefixes.some((p) => pathname.startsWith(p)) && !authenticated) {
      // Guarda o destino: depois do login a tela volta para a rota pedida (ex.: link de chamado).
      const loginUrl = new URL(loginPath, request.url);
      const destination = `${pathname}${request.nextUrl.search}`;
      if (destination !== '/') loginUrl.searchParams.set('returnTo', destination);
      return finish(NextResponse.redirect(loginUrl));
    }

    if (resolved.session && options.guard) {
      const blocked = await options.guard(request, resolved.session);
      if (blocked) return finish(blocked);
    }

    return next();
  };
}
