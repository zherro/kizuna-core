import { getAuthHeaderFromCookies } from '../auth';

const PGRST = process.env.POSTGREST_URL || 'http://127.0.0.1:3000';

function shellEscape(value: string) {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

/** Cabeçalhos com credencial: nunca vão inteiros para o log. */
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'apikey']);

export function maskHeaderValue(key: string, value: string): string {
  if (!SENSITIVE_HEADERS.has(key.toLowerCase())) return value;
  const scheme = value.match(/^(Bearer|Basic)\s+/i)?.[0] ?? '';
  return `${scheme}***`;
}

export function buildCurlCommand(url: string, method: string, headers: Headers, body?: string) {
  const parts = ['curl', '-i', '-X', method, shellEscape(url)];

  headers.forEach((value, key) => {
    parts.push('-H', shellEscape(`${key}: ${maskHeaderValue(key, value)}`));
  });

  if (body) {
    parts.push('--data-raw', shellEscape(body));
  }

  return parts.join(' ');
}

/**
 * `DEBUG_HTTP=1` loga cada chamada ao PostgREST como `curl` (só para dev). Em produção a flag é
 * ignorada: o corpo leva dados pessoais e o log do container é guardado. A credencial sai sempre
 * mascarada.
 */
export function debugHttpEnabled(): boolean {
  return process.env.DEBUG_HTTP === '1' && process.env.NODE_ENV !== 'production';
}

function logCurl(url: string, method: string, headers: Headers, body?: string) {
  if (!debugHttpEnabled()) return;
  console.info('[postgrest.curl]', buildCurlCommand(url, method, headers, body));
}

function resolveAuthOverride(opts?: { auth?: string | null }) {
  if (!opts) return { hasOverride: false, value: undefined as string | null | undefined };
  if (Object.prototype.hasOwnProperty.call(opts, 'auth')) {
    return { hasOverride: true, value: opts.auth };
  }
  return { hasOverride: false, value: undefined as string | null | undefined };
}

export async function buildPgHeaders(
  init?: RequestInit,
  opts?: { auth?: string | null },
  prefer?: string
) {
  const { hasOverride, value } = resolveAuthOverride(opts);
  const auth = hasOverride ? value : await getAuthHeaderFromCookies();

  const headers = new Headers(init?.headers);
  const method = (init?.method || 'GET').toUpperCase();

  headers.set('Accept', 'application/json');
  headers.set('Content-Type', 'application/json');
  if (prefer) headers.set('Prefer', prefer);

  if ((method === 'POST' || method === 'PUT') && !headers.has('Prefer') && !prefer) {
    headers.set('Prefer', 'return=representation');
  }

  if (auth) headers.set('Authorization', auth);
  return headers;
}

export async function pgrstRpc(
  name: string,
  body: unknown,
  opts?: { auth?: string | null; schema?: string }
) {
  const { hasOverride, value } = resolveAuthOverride(opts);
  const auth = hasOverride ? value : await getAuthHeaderFromCookies();
  const url = `${PGRST}/rpc/${encodeURIComponent(name)}`;
  const payload = JSON.stringify(body ?? {});
  const headersData: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(auth ? { Authorization: auth } : {}),
  };

  if (opts?.schema) {
    headersData['Accept-Profile'] = opts.schema;
    headersData['Content-Profile'] = opts.schema;
  }

  const headers = new Headers(headersData);

  logCurl(url, 'POST', headers, payload);

  return fetch(url, {
    method: 'POST',
    headers,
    body: payload,
    cache: 'no-store',
  });
}

export async function pgrstTable(
  path: string,
  init?: RequestInit,
  /**
   * `schema`: manda Accept-Profile/Content-Profile. Sem ele vale o 1º schema de
   * PGRST_DB_SCHEMAS — que muda de instalação para instalação (`auth,public` vs `public,auth`).
   */
  opts?: { auth?: string | null; schema?: string }
) {
  const headers = await buildPgHeaders(init, opts);
  if (opts?.schema) {
    headers.set('Accept-Profile', opts.schema);
    headers.set('Content-Profile', opts.schema);
  }
  const url = `${PGRST}${path}`;
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? init.body : undefined;

  logCurl(url, method, headers, body);

  // `no-store` é o default (leitura sempre fresca), mas o caller pode optar por cache
  // passando `cache` / `next` no `init` — ex.: uma leitura pública de config global que
  // pode ser ISR (ver docs/manutencao/hardening.md §1/§2). O spread depois do default deixa o caller vencer.
  return fetch(url, {
    cache: 'no-store',
    ...(init || {}),
    headers,
  });
}
