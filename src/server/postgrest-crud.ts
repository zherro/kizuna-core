import { revalidateTag, unstable_cache } from 'next/cache';
import { NextResponse } from 'next/server';
import { getAuthHeaderFromCookies, getSession } from './auth';
import { rpcAuthMode } from './rpc-auth';
import { GENERIC_PG_ERROR_MESSAGE, publicPgError, type PublicPgError } from './api-error';
import { pgrstRpc, pgrstTable } from './postrest/conn';
import { postgrestResources, postgrestRpcs, type ResourceConfig } from '@/lib/server/resources';
import type { ResourceSeed } from '../client/hooks/resource-seed';

type RecordValue = Record<string, unknown>;

function getResourceConfig(resource: string) {
  const config = postgrestResources[resource];
  if (!config) return null;
  return config;
}

/**
 * Erro do PostgREST → corpo seguro para o cliente (`publicPgError`, mesma regra do
 * /api/postgrest/rpc): só a mensagem de erro levantado pelo app (RAISE nosso) passa; texto cru do
 * banco (coluna inexistente, valores de outras linhas em `details`) fica no log do servidor.
 */
export function parsePgError(payload: unknown): PublicPgError {
  return publicPgError(payload, GENERIC_PG_ERROR_MESSAGE, '[resources] erro do PostgREST');
}

/** Nome de coluna aceito em `filter.<col>`, `filter_cs.<col>` e `orderBy`. */
const COLUMN_NAME = /^[a-z_][a-z0-9_]*$/;

export function isSafeColumnName(name: string): boolean {
  return COLUMN_NAME.test(name);
}

/**
 * Colunas REAIS (top-level) do `select` do recurso: `col`, `alias:col` → `col`, `col::text` → `col`,
 * `col->>chave` → `col`. Embeds (`rel(...)`, `alias:rel!fk(...)`, `...rel(...)`) não entram — o
 * filtro genérico só aceita coluna da própria tabela. `*` → `null` (todas as colunas já saem).
 */
export function selectColumns(select: string): Set<string> | null {
  const out = new Set<string>();
  let depth = 0;
  let current = '';
  const items: string[] = [];
  for (const ch of select) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  items.push(current);
  for (const raw of items) {
    const item = raw.trim();
    if (!item || item.includes('(') || item.startsWith('...')) continue;
    if (item === '*') return null;
    // `alias:col` (um `:` só); `::` é cast, não alias.
    const noCast = item.split('::')[0];
    const colon = noCast.indexOf(':');
    const source = colon >= 0 ? noCast.slice(colon + 1) : noCast;
    const column = source.split('->')[0].trim();
    if (isSafeColumnName(column)) out.add(column);
  }
  return out;
}

/**
 * Colunas que o cliente pode usar em `filter.<col>`, `filter_cs.<col>` e `orderBy`: as que o
 * próprio recurso já devolve (`select`), as de busca, a PK, o soft delete, a ordem padrão e as
 * liberadas em `filterableColumns`. Sem isto, qualquer coluna da tabela servia de oráculo — ex.:
 * `reviews?filter.author_name=Maria Silva` revelava o nome completo por trás do mascarado.
 * `null` = recurso com `select: '*'` (já devolve tudo; nada a esconder pelo filtro).
 */
export function allowedFilterColumns(config: ResourceConfig): Set<string> | null {
  const fromSelect = selectColumns(config.select);
  if (!fromSelect) return null;
  for (const col of [
    ...config.searchableColumns,
    ...(config.searchableNumericColumns ?? []),
    config.primaryKey,
    config.softDeleteField,
    config.defaultOrder?.split('.')[0],
    ...(config.filterableColumns ?? []),
  ]) {
    if (col) fromSelect.add(col.trim());
  }
  return fromSelect;
}

function columnNotAllowed(column: string) {
  return NextResponse.json(
    { message: `Filtro ou ordenação por "${column}" não é permitido neste recurso.` },
    { status: 400 }
  );
}

function parseTotalFromContentRange(contentRange: string | null) {
  if (!contentRange) return 0;
  const total = contentRange.split('/').at(-1);
  const parsed = Number(total);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Maior termo de busca aceito — mais que isso só custa ao banco. */
export const MAX_SEARCH_LENGTH = 100;

/**
 * Termo de busca do usuário pronto para virar padrão de `ilike`: sem `*` (o curinga é nosso),
 * caracteres de controle viram espaço, e no máximo `MAX_SEARCH_LENGTH` caracteres.
 */
export function normalizeSearchTerm(raw: string): string {
  return raw
    .replace(/\*/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_SEARCH_LENGTH)
    .trim();
}

/**
 * Valor entre aspas duplas para filtros lógicos do PostgREST (`or=(...)`, `and=(...)`): dentro
 * das aspas, `,` `.` `(` `)` `:` são texto; `\` e `"` são escapados com `\`. O `*` continua
 * virando `%` no `like/ilike` (o PostgREST converte depois de ler o valor).
 */
export function quotePostgrestValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

function parsePositiveInt(value: string | null, fallback: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

function parseFilterValue(value: string) {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return 'true';
  if (normalized === 'false') return 'false';
  return value.trim();
}

function mapRows(config: ResourceConfig, rows: unknown) {
  const list = Array.isArray(rows) ? rows : [];
  return list.map((item) => {
    const record = (item ?? {}) as RecordValue;
    return config.mapOutput ? config.mapOutput(record) : record;
  });
}

function getSchemaHeaders(config: ResourceConfig, method: 'GET' | 'POST' | 'PATCH' | 'DELETE') {
  const headers: Record<string, string> = {};
  if (!config.schema) return headers;

  headers['Accept-Profile'] = config.schema;
  if (method !== 'GET') {
    headers['Content-Profile'] = config.schema;
  }

  // Só em escrita: no GET este Prefer sobrescreveria o `count=exact` da listagem (total: 0).
  if (method !== 'GET' && config.returnRepresentation && !config?.returnCountPreferDisabled) {
    headers['Prefer'] = 'return=representation';
  }

  return headers;
}

/** Resposta com dado ou cookie de usuário: nem CDN nem proxy compartilhado guardam. */
export const PRIVATE_NO_STORE = 'private, no-store';

/** A requisição trouxe cookie de sessão? (fora de contexto do Next — scripts/testes — conta como não). */
async function hasSessionCookie(): Promise<boolean> {
  try {
    return (await getAuthHeaderFromCookies()) !== null;
  } catch {
    return false;
  }
}

async function ensureAuthenticated() {
  const session = await getSession();
  if (!session) {
    return {
      error: NextResponse.json(
        { message: 'Sessao expirada. Faca login novamente.' },
        { status: 401 }
      ),
      authHeader: null as string | null,
    };
  }

  if (session.role !== 'auth_user') {
    return {
      error: NextResponse.json(
        {
          message: 'Sessao sem role autorizada para operacoes protegidas.',
          details: `Role atual: ${session.role ?? 'undefined'}`,
        },
        { status: 403 }
      ),
      authHeader: null as string | null,
    };
  }

  const authHeader = await getAuthHeaderFromCookies();
  if (!authHeader) {
    return {
      error: NextResponse.json(
        { message: 'Nao foi possivel montar o token de autenticacao.' },
        { status: 401 }
      ),
      authHeader: null as string | null,
    };
  }

  return { error: null, authHeader };
}

/**
 * Cache no SERVIDOR das listagens públicas (`publicCacheSeconds` + `listRequiresAuth: false`: taxonomia,
 * estatísticas do carrossel de categorias...). O `Cache-Control` sozinho só vale para quem tem CDN na
 * frente; sem CDN cada visitante novo fazia o Next ir ao PostgREST/banco. Com isto o Next guarda o
 * resultado pelo TTL do recurso e só consulta o banco quando expira ou quando alguém grava (create,
 * update e delete chamam `bustPublicLists`). A chave inclui o recurso e a consulta inteira (filtros,
 * busca, página, ordem). Erro NUNCA é cacheado: a função lança e o `unstable_cache` não guarda.
 */
export const PUBLIC_LISTS_TAG = 'public-lists';

class PublicListError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown
  ) {
    super('public list failed');
  }
}

const publicListCaches = new Map<number, ReturnType<typeof makePublicListCache>>();

function makePublicListCache(ttl: number) {
  return unstable_cache(
    async (resource: string, queryString: string) => {
      const cfg = getResourceConfig(resource);
      if (!cfg) throw new PublicListError(404, null);
      const response = await pgrstTable(
        `/${cfg.table}?${queryString}`,
        {
          method: 'GET',
          headers: {
            ...(cfg.returnCountPreferDisabled ? {} : { Prefer: 'count=exact' }),
            ...getSchemaHeaders(cfg, 'GET'),
          },
        },
        { auth: null }
      );
      const payload = (await response.json().catch(() => null)) as unknown;
      if (!response.ok) throw new PublicListError(response.status, payload);
      return {
        items: mapRows(cfg, payload),
        total: parseTotalFromContentRange(response.headers.get('content-range')),
      };
    },
    ['public-list:v1'],
    { revalidate: ttl, tags: [PUBLIC_LISTS_TAG] }
  );
}

function getPublicListCache(ttl: number) {
  let cache = publicListCaches.get(ttl);
  if (!cache) {
    cache = makePublicListCache(ttl);
    publicListCaches.set(ttl, cache);
  }
  return cache;
}

/** Depois de gravar: descarta as listagens públicas em cache (a próxima leitura vai ao banco). */
function bustPublicLists() {
  try {
    revalidateTag(PUBLIC_LISTS_TAG, { expire: 0 });
  } catch {
    // fora de um contexto de requisição do Next (testes/scripts): nada a invalidar
  }
}

export async function listResource(resource: string, request: Request) {
  const config = getResourceConfig(resource);
  if (!config) {
    return NextResponse.json({ message: 'Recurso nao suportado.' }, { status: 404 });
  }
  const t0 = performance.now();
  let authHeader: string | null = null;
  if (config.listRequiresAuth ?? true) {
    const authState = await ensureAuthenticated();
    if (authState.error) return authState.error;
    authHeader = authState.authHeader;
  }
  const tAuth = performance.now();

  const { searchParams } = new URL(request.url);
  const page = parsePositiveInt(searchParams.get('page'), 1);
  const pageSize = Math.min(
    parsePositiveInt(searchParams.get('pageSize'), 20),
    config.maxPageSize ?? 100
  );
  const offset = (page - 1) * pageSize;
  const search = (searchParams.get('search') ?? '').trim();
  const requestedOrder = (searchParams.get('orderBy') ?? '').trim();
  const allowed = allowedFilterColumns(config);
  const isAllowed = (column: string) => allowed === null || allowed.has(column);
  if (requestedOrder && isSafeColumnName(requestedOrder) && !isAllowed(requestedOrder)) {
    return columnNotAllowed(requestedOrder);
  }
  // Coluna de ordenação vinda do cliente só com nome simples; senão vale a ordem padrão.
  const orderBy = (
    requestedOrder && isSafeColumnName(requestedOrder)
      ? requestedOrder
      : (config?.defaultOrder ?? '')
  ).trim();
  const orderDirection =
    (searchParams.get('orderDirection') ?? 'asc').toLowerCase() === 'desc' ? 'desc' : 'asc';

  const query = new URLSearchParams({
    select: config.select,
    limit: String(pageSize),
    ...(orderBy
      ? {
          offset: String(offset),
          // Desempate pela PK: com empate na coluna de ordenação (ex.: created_at igual de um
          // import em lote) a ordem varia entre requisições e as páginas repetem/pulam linhas.
          order:
            orderBy === config.primaryKey
              ? `${orderBy}.${orderDirection}`
              : `${orderBy}.${orderDirection},${config.primaryKey}.${orderDirection}`,
        }
      : { offset: String(offset) }),
  });

  const normalizedSearch = normalizeSearchTerm(search);
  if (normalizedSearch && config.searchableColumns.length > 0) {
    // O termo vai ENTRE ASPAS no `or=(...)`: vírgula, parênteses e ponto dentro dele são texto,
    // não sintaxe do PostgREST (antes, `a),id.gt.0,(title.ilike.*` injetava condições).
    const pattern = quotePostgrestValue(`*${normalizedSearch}*`);
    const clauses = config.searchableColumns.map((column) => `${column}.ilike.${pattern}`);
    if (/^\d{1,18}$/.test(normalizedSearch)) {
      for (const column of config.searchableNumericColumns ?? []) {
        clauses.push(`${column}.eq.${Number(normalizedSearch)}`);
      }
    }
    query.set('or', `(${clauses.join(',')})`);
  }

  // Filtros do cliente: só nomes de coluna simples — nada de `select`, `order`, `or`, `limit`
  // ou outros parâmetros do PostgREST (que não casam com o padrão: têm de ser uma coluna).
  const reserved = new Set([
    'select',
    'order',
    'limit',
    'offset',
    'or',
    'and',
    'not',
    'on_conflict',
    'columns',
  ]);
  for (const [key, value] of searchParams.entries()) {
    if (key.startsWith('filter_cs.')) {
      const field = key.slice('filter_cs.'.length).trim();
      const filterValue = value.trim();
      if (field && filterValue && isSafeColumnName(field) && !reserved.has(field)) {
        if (!isAllowed(field)) return columnNotAllowed(field);
        query.set(field, `cs.${filterValue}`);
      }
      continue;
    }
    if (!key.startsWith('filter.')) continue;
    const field = key.slice('filter.'.length).trim();
    const filterValue = value.trim();
    if (!field || !filterValue || !isSafeColumnName(field) || reserved.has(field)) continue;
    // Coluna fora da lista do recurso: 400 (não ignora em silêncio — a tela veria dado sem filtro).
    if (!isAllowed(field)) return columnNotAllowed(field);
    query.set(field, `eq.${parseFilterValue(filterValue)}`);
  }

  // Depois dos filtros do cliente: `filter.<softDeleteField>=true` não traz o que foi apagado.
  if (config.softDeleteField) {
    query.set(config.softDeleteField, 'eq.false');
  }

  let items: ReturnType<typeof mapRows>;
  let total: number;
  let tPgrst: number;

  const cacheTtl =
    config.publicCacheSeconds && config.listRequiresAuth === false ? config.publicCacheSeconds : 0;
  if (cacheTtl) {
    // Listagem pública: servida do cache do servidor (ver `getPublicListCache`).
    try {
      ({ items, total } = await getPublicListCache(cacheTtl)(resource, query.toString()));
    } catch (error) {
      if (error instanceof PublicListError) {
        const err = parsePgError(error.body);
        return NextResponse.json(err, { status: error.status });
      }
      throw error;
    }
    tPgrst = performance.now();
  } else {
    const response = await pgrstTable(
      `/${config.table}?${query.toString()}`,
      {
        method: 'GET',
        headers: {
          ...(config?.returnCountPreferDisabled ? {} : { Prefer: 'count=exact' }),
          ...getSchemaHeaders(config, 'GET'),
        },
      },
      { auth: authHeader }
    );
    tPgrst = performance.now();

    const payload = (await response.json().catch(() => null)) as unknown;

    if (!response.ok) {
      const err = parsePgError(payload);
      return NextResponse.json(err, { status: response.status });
    }

    items = mapRows(config, payload);
    total = parseTotalFromContentRange(response.headers.get('content-range'));
  }
  const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;

  const result = NextResponse.json({
    items,
    page,
    pageSize,
    total,
    totalPages,
  });
  // Listagem pública marcada como cacheável: navegador guarda 1/5 do TTL, CDN o TTL inteiro e
  // serve velho enquanto renova. Só para visitante ANÔNIMO: com sessão (recurso autenticado ou
  // listagem pública pedida por quem está logado) a resposta é `private, no-store` — o proxy pode
  // ter anexado um `Set-Cookie: session=...` renovado, que um cache compartilhado não pode guardar.
  const withSession = authHeader !== null || (await hasSessionCookie());
  if (withSession) {
    result.headers.set('Cache-Control', PRIVATE_NO_STORE);
  } else if (cacheTtl) {
    const ttl = cacheTtl;
    result.headers.set(
      'Cache-Control',
      `public, max-age=${Math.floor(ttl / 5)}, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`
    );
  }
  // Só em dev: aparece na aba Network > Timing do navegador (separa sessão × PostgREST × resto).
  if (process.env.NODE_ENV !== 'production') {
    const ms = (n: number) => n.toFixed(1);
    result.headers.set(
      'Server-Timing',
      `auth;dur=${ms(tAuth - t0)}, pgrst;dur=${ms(tPgrst - tAuth)}, total;dur=${ms(performance.now() - t0)}`
    );
  }
  return result;
}

export async function createResource(resource: string, request: Request) {
  const authState = await ensureAuthenticated();
  if (authState.error) return authState.error;

  const config = getResourceConfig(resource);
  if (!config) {
    return NextResponse.json({ message: 'Recurso nao suportado.' }, { status: 404 });
  }

  const input = ((await request.json().catch(() => null)) as RecordValue | null) ?? {};
  const mappedInput = config.mapInput ? config.mapInput(input) : input;

  if (config.requiredFields?.length) {
    for (const field of config.requiredFields) {
      const value = String(mappedInput[field] ?? '').trim();
      if (!value) {
        return NextResponse.json(
          { message: `Informe o campo obrigatorio: ${field}.` },
          { status: 400 }
        );
      }
    }
  }

  const schemaHeaders = getSchemaHeaders(config, 'POST');
  const upsert = config.upsertOn ? `&on_conflict=${encodeURIComponent(config.upsertOn)}` : '';
  const response = await pgrstTable(
    `/${config.table}?select=${encodeURIComponent(config.select)}${upsert}`,
    {
      method: 'POST',
      headers: {
        ...schemaHeaders,
        ...(config.upsertOn
          ? {
              Prefer: [schemaHeaders.Prefer, 'resolution=merge-duplicates']
                .filter(Boolean)
                .join(','),
            }
          : {}),
      },
      body: JSON.stringify(mappedInput),
    },
    { auth: authState.authHeader }
  );

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const err = parsePgError(payload);
    return NextResponse.json(err, { status: response.status });
  }

  const [created] = mapRows(config, payload);
  bustPublicLists();
  return NextResponse.json(
    { message: 'Registro criado com sucesso.', item: created },
    { status: 201 }
  );
}

export async function getResourceById(resource: string, id: string) {
  const response = await getResourceByIdUncached(resource, id);
  // Registro lido com a sessão do usuário: nunca em cache compartilhado.
  response.headers.set('Cache-Control', PRIVATE_NO_STORE);
  return response;
}

async function getResourceByIdUncached(resource: string, id: string) {
  const authState = await ensureAuthenticated();
  if (authState.error) return authState.error;

  const config = getResourceConfig(resource);
  if (!config) {
    return NextResponse.json({ message: 'Recurso nao suportado.' }, { status: 404 });
  }

  const query = new URLSearchParams({
    [config.primaryKey]: `eq.${id}`,
    select: config.select,
    limit: '1',
  });

  if (config.softDeleteField) {
    query.set(config.softDeleteField, 'eq.false');
  }

  const response = await pgrstTable(
    `/${config.table}?${query.toString()}`,
    {
      method: 'GET',
      headers: {
        ...getSchemaHeaders(config, 'GET'),
      },
    },
    { auth: authState.authHeader }
  );

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const err = parsePgError(payload);
    return NextResponse.json(err, { status: response.status });
  }

  const [item] = mapRows(config, payload);
  if (!item) {
    return NextResponse.json({ message: 'Registro nao encontrado.' }, { status: 404 });
  }

  return NextResponse.json({ item });
}

/**
 * PATCH parcial de `toggleFields`: o corpo tem só essas chaves, todas booleanas → devolve o corpo
 * como está (sem `mapInput`). Qualquer outra chave ou valor não booleano → null (fluxo normal).
 */
export function pickToggleInput(config: ResourceConfig, input: RecordValue): RecordValue | null {
  const allowed = config.toggleFields;
  const keys = Object.keys(input);
  if (!allowed?.length || keys.length === 0) return null;
  const ok = keys.every((k) => allowed.includes(k) && typeof input[k] === 'boolean');
  return ok ? { ...input } : null;
}

export async function updateResource(
  resource: string,
  id: string,
  request: Request,
  options: {
    skipMapInput: boolean;
  } = {
    skipMapInput: false,
  }
) {
  const authState = await ensureAuthenticated();
  if (authState.error) return authState.error;

  const config = getResourceConfig(resource);
  if (!config) {
    return NextResponse.json({ message: 'Recurso nao suportado.' }, { status: 404 });
  }

  const input = ((await request.json().catch(() => null)) as RecordValue | null) ?? {};
  const toggle = pickToggleInput(config, input);
  const mappedInput =
    toggle ?? (!options?.skipMapInput && config.mapInput ? config.mapInput(input) : input);

  if (!toggle && config.requiredFields?.length) {
    for (const field of config.requiredFields) {
      const value = String(mappedInput[field] ?? '').trim();
      if (!value) {
        return NextResponse.json(
          { message: `Informe o campo obrigatorio: ${field}.` },
          { status: 400 }
        );
      }
    }
  }

  const query = new URLSearchParams({
    [config.primaryKey]: `eq.${id}`,
    select: config.select,
  });

  const response = await pgrstTable(
    `/${config.table}?${query.toString()}`,
    {
      method: 'PATCH',
      headers: {
        Prefer: 'return=representation',
        ...getSchemaHeaders(config, 'PATCH'),
      },
      body: JSON.stringify(mappedInput),
    },
    { auth: authState.authHeader }
  );

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const err = parsePgError(payload);
    return NextResponse.json(err, { status: response.status });
  }

  const [updated] = mapRows(config, payload);
  if (!updated) {
    return NextResponse.json({ message: 'Registro nao encontrado.' }, { status: 404 });
  }

  bustPublicLists();
  return NextResponse.json({ message: 'Registro atualizado com sucesso.', item: updated });
}

export async function deleteResource(resource: string, id: string) {
  const authState = await ensureAuthenticated();
  if (authState.error) return authState.error;

  const config = getResourceConfig(resource);
  if (!config) {
    return NextResponse.json({ message: 'Recurso nao suportado.' }, { status: 404 });
  }

  const query = new URLSearchParams({
    [config.primaryKey]: `eq.${id}`,
    select: config.primaryKey,
  });

  const response = await pgrstTable(
    `/${config.table}?${query.toString()}`,
    config.softDeleteField
      ? {
          method: 'PATCH',
          headers: {
            Prefer: 'return=representation',
            ...getSchemaHeaders(config, 'PATCH'),
          },
          body: JSON.stringify({ [config.softDeleteField]: true }),
        }
      : {
          method: 'DELETE',
          headers: {
            Prefer: 'return=representation',
            ...getSchemaHeaders(config, 'DELETE'),
          },
        },
    { auth: authState.authHeader }
  );

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const err = parsePgError(payload);
    return NextResponse.json(err, { status: response.status });
  }

  const deletedRows = Array.isArray(payload) ? payload : [];
  if (deletedRows.length === 0) {
    return NextResponse.json({ message: 'Registro nao encontrado.' }, { status: 404 });
  }

  bustPublicLists();
  return NextResponse.json({ message: 'Registro removido com sucesso.' });
}

/**
 * Semente de listagem pública para a página entregar ao cliente (`ResourceSeedProvider`): o MESMO
 * resultado de `GET /api/resources/{resource}?pageSize={pageSize}` (passa por `listResource`, com o
 * cache de servidor das listagens públicas e o mapeamento do recurso), sem o navegador ter de buscar
 * depois de montar. Só recurso público (`listRequiresAuth: false`, não lê cookies — serve em página
 * estática/ISR). Qualquer falha → `null` (o cliente busca como antes).
 */
export async function loadPublicResourceSeed(
  resource: string,
  pageSize = 1000
): Promise<ResourceSeed | null> {
  const config = getResourceConfig(resource);
  if (!config || config.listRequiresAuth !== false) return null;
  try {
    const response = await listResource(
      resource,
      new Request(`http://internal/api/resources/${resource}?pageSize=${pageSize}`)
    );
    if (!response.ok) return null;
    const data = (await response.json().catch(() => null)) as {
      items?: ResourceSeed['items'];
      total?: number;
    } | null;
    if (!data || !Array.isArray(data.items)) return null;
    const items = data.items;
    return {
      resource,
      items,
      pageSize,
      // total 0 = sem contagem (Content-Range ausente): não dá para garantir que veio tudo.
      complete: typeof data.total === 'number' && data.total > 0 && items.length >= data.total,
    };
  } catch {
    return null;
  }
}

/**
 * Fetch resource items directly from a server component or API route,
 * bypassing the HTTP /api/resources/ layer. Auth is explicit — pass null
 * for public resources, or an auth header string for authenticated calls.
 *
 * Applies the resource config's select and mapOutput automatically.
 */
export async function serverFetchResource<T = RecordValue>(
  resource: string,
  filters: Record<string, string> = {},
  options: {
    auth?: string | null;
    limit?: number;
    orderBy?: string;
    orderDirection?: 'asc' | 'desc';
    /**
     * Segundos de cache (ISR) para esta leitura. Só use em leitura pública, estável e sem
     * `auth` — ex.: config global lida no layout raiz (ver docs/manutencao/hardening.md §1/§2). Omitido =
     * `no-store` (default, sempre fresco).
     */
    revalidate?: number;
    /**
     * Filtros PostgREST com operador explícito (`filters` é sempre `eq`) — ex.:
     * `{ city_ibge: 'in.(5103403,5108402)', uid: 'neq.<uid>', or: '(expires_at.is.null,...)' }`.
     */
    where?: Record<string, string>;
  } = {}
): Promise<T[]> {
  const config = getResourceConfig(resource);
  if (!config) throw new Error(`Resource "${resource}" not found.`);

  const query = new URLSearchParams({ select: config.select });

  for (const [field, value] of Object.entries(filters)) {
    query.set(field, `eq.${value}`);
  }
  for (const [field, value] of Object.entries(options.where ?? {})) {
    query.append(field, value);
  }

  const orderDir = options.orderDirection ?? 'asc';
  query.set('order', `${options.orderBy ?? config.defaultOrder}.${orderDir}`);

  if (options.limit != null) {
    query.set('limit', String(options.limit));
  }

  const response = await pgrstTable(
    `/${config.table}?${query.toString()}`,
    {
      method: 'GET',
      headers: getSchemaHeaders(config, 'GET'),
      ...(options.revalidate != null
        ? { cache: undefined, next: { revalidate: options.revalidate } }
        : {}),
    },
    { auth: options.auth ?? null }
  );

  if (!response.ok) {
    const err = parsePgError(await response.json().catch(() => null));
    throw new Error(err.message);
  }

  const payload = await response.json().catch(() => []);
  return mapRows(config, payload) as T[];
}

export function isRpcResource(resource: string) {
  return Boolean(postgrestRpcs[resource]);
}

export async function executeRpcResource(resource: string, request: Request) {
  const config = postgrestRpcs[resource];
  if (!config) {
    return NextResponse.json({ message: 'RPC nao suportada.' }, { status: 404 });
  }

  let authHeader: string | null = null;
  const authMode = rpcAuthMode(config);
  if (authMode === 'required') {
    const authState = await ensureAuthenticated();
    if (authState.error) return authState.error;
    authHeader = authState.authHeader;
  } else if (authMode === 'optional') {
    const session = await getSession();
    if (session?.role === 'auth_user') authHeader = await getAuthHeaderFromCookies();
  }

  const raw = ((await request.json().catch(() => null)) ?? {}) as RecordValue;
  const params = config.mapParams ? config.mapParams(raw) : raw;

  const response = await pgrstRpc(resource, params, {
    auth: authHeader,
    schema: config.schema,
  });

  const payload = (await response.json().catch(() => null)) as unknown;

  if (!response.ok) {
    const err = parsePgError(payload);
    return NextResponse.json(err, { status: response.status });
  }

  return NextResponse.json({ items: Array.isArray(payload) ? payload : [], payload });
}
