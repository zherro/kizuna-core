import { beforeEach, describe, expect, it, vi } from 'vitest';

const { resources, pgrstTable, unstableCache, revalidateTag, authHeader } = vi.hoisted(() => ({
  resources: {} as Record<string, unknown>,
  // cookie de sessão da requisição (null = visitante anônimo)
  authHeader: { value: 'Bearer x' as string | null },
  pgrstTable: vi.fn(),
  // passa direto: o teste valida o que o código manda cachear, não o cache do Next
  unstableCache: vi.fn((fn: unknown) => fn),
  revalidateTag: vi.fn(),
}));

vi.mock('next/cache', () => ({ unstable_cache: unstableCache, revalidateTag }));
vi.mock('@/lib/server/resources', () => ({ postgrestResources: resources, postgrestRpcs: {} }));
vi.mock('./auth', () => ({
  getAuthHeaderFromCookies: vi.fn(async () => authHeader.value),
  getSession: vi.fn(async () => ({ userId: 'u', role: 'auth_user' })),
}));
vi.mock('./postrest/conn', () => ({ pgrstRpc: vi.fn(), pgrstTable }));

import {
  PUBLIC_LISTS_TAG,
  createResource,
  getResourceById,
  listResource,
  loadPublicResourceSeed,
} from './postgrest-crud';

const base = {
  table: 'categories',
  select: 'id,name',
  primaryKey: 'id',
  searchableColumns: [],
  defaultOrder: 'name',
};

function pgOk(rows: unknown[], total = rows.length) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-range': `0-${Math.max(total - 1, 0)}/${total}` }),
    json: async () => rows,
  };
}

const req = (qs = '') => new Request(`http://x/api/resources/r${qs}`);

beforeEach(() => {
  authHeader.value = 'Bearer x';
  pgrstTable.mockReset();
  revalidateTag.mockReset();
  for (const k of Object.keys(resources)) delete resources[k];
});

describe('cache no servidor das listagens públicas', () => {
  it('listagem pública com publicCacheSeconds: consulta sem auth, devolve itens e Cache-Control', async () => {
    authHeader.value = null;
    resources.cats = { ...base, listRequiresAuth: false, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue(pgOk([{ id: 1, name: 'Cinema' }]));
    const res = await listResource('cats', req('?pageSize=10'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toEqual([{ id: 1, name: 'Cinema' }]);
    expect(body.total).toBe(1);
    expect(res.headers.get('Cache-Control')).toContain('s-maxage=300');
    expect(pgrstTable).toHaveBeenCalledTimes(1);
    expect(pgrstTable.mock.calls[0][2]).toEqual({ auth: null });
    expect(unstableCache).toHaveBeenCalled();
  });

  it('recurso autenticado nunca entra no cache compartilhado', async () => {
    resources.priv = { ...base, listRequiresAuth: true, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue(pgOk([{ id: 9, name: 'X' }]));
    unstableCache.mockClear();
    const res = await listResource('priv', req());
    expect(res.status).toBe(200);
    expect(unstableCache).not.toHaveBeenCalled();
    expect(pgrstTable.mock.calls[0][2]).toEqual({ auth: 'Bearer x' });
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('listagem pública pedida por quem tem sessão: private, no-store (nada de s-maxage)', async () => {
    resources.cats = { ...base, listRequiresAuth: false, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue(pgOk([{ id: 1, name: 'Cinema' }]));
    const res = await listResource('cats', req());
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    // o dado continua vindo do cache do servidor, consultado sem o token
    expect(pgrstTable.mock.calls[0][2]).toEqual({ auth: null });
  });

  it('listagem pública sem publicCacheSeconds, anônima: sem Cache-Control', async () => {
    authHeader.value = null;
    resources.cats = { ...base, listRequiresAuth: false };
    pgrstTable.mockResolvedValue(pgOk([{ id: 1, name: 'Cinema' }]));
    const res = await listResource('cats', req());
    expect(res.headers.get('Cache-Control')).toBeNull();
  });

  it('getResourceById (sempre autenticado): private, no-store, inclusive no 404', async () => {
    resources.priv = { ...base, listRequiresAuth: true };
    pgrstTable.mockResolvedValue(pgOk([{ id: 9, name: 'X' }]));
    const ok = await getResourceById('priv', '9');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store');
    pgrstTable.mockResolvedValue(pgOk([]));
    const none = await getResourceById('priv', '10');
    expect(none.status).toBe(404);
    expect(none.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('erro do PostgREST na listagem pública vira a resposta de erro (e não é cacheado)', async () => {
    resources.cats = { ...base, listRequiresAuth: false, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers(),
      json: async () => ({ message: 'indisponível' }),
    });
    const res = await listResource('cats', req());
    expect(res.status).toBe(503);
    expect((await res.json()).message).toBe('Não deu para concluir. Tente de novo.');
  });

  it('gravar (create) invalida a tag das listagens públicas', async () => {
    resources.cats = { ...base, listRequiresAuth: false, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue({
      ok: true,
      status: 201,
      headers: new Headers(),
      json: async () => [{ id: 2, name: 'Novo' }],
    });
    const res = await createResource(
      'cats',
      new Request('http://x/api/resources/cats', {
        method: 'POST',
        body: JSON.stringify({ name: 'Novo' }),
      })
    );
    expect(res.status).toBe(201);
    expect(revalidateTag).toHaveBeenCalledWith(PUBLIC_LISTS_TAG, { expire: 0 });
  });
});

describe('loadPublicResourceSeed (semente da página para o cliente)', () => {
  it('lista pública inteira: mesmos itens da rota, marcada como completa', async () => {
    resources.cats = {
      ...base,
      listRequiresAuth: false,
      publicCacheSeconds: 300,
      maxPageSize: 1000,
    };
    pgrstTable.mockResolvedValue(
      pgOk([
        { id: 1, name: 'Cinema' },
        { id: 2, name: 'Teatro' },
      ])
    );
    const seed = await loadPublicResourceSeed('cats');
    expect(seed).toEqual({
      resource: 'cats',
      items: [
        { id: 1, name: 'Cinema' },
        { id: 2, name: 'Teatro' },
      ],
      pageSize: 1000,
      complete: true,
    });
    expect(pgrstTable.mock.calls[0][2]).toEqual({ auth: null });
  });

  it('total maior que o que veio: semente parcial', async () => {
    resources.cats = { ...base, listRequiresAuth: false, maxPageSize: 1000 };
    pgrstTable.mockResolvedValue(pgOk([{ id: 1, name: 'Cinema' }], 5));
    expect((await loadPublicResourceSeed('cats'))?.complete).toBe(false);
  });

  it('recurso autenticado ou desconhecido: null, sem consultar', async () => {
    resources.priv = { ...base, listRequiresAuth: true };
    expect(await loadPublicResourceSeed('priv')).toBeNull();
    expect(await loadPublicResourceSeed('nada')).toBeNull();
    expect(pgrstTable).not.toHaveBeenCalled();
  });

  it('erro do PostgREST: null (o cliente busca como antes)', async () => {
    resources.cats = { ...base, listRequiresAuth: false, publicCacheSeconds: 300 };
    pgrstTable.mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers(),
      json: async () => ({ message: 'indisponível' }),
    });
    expect(await loadPublicResourceSeed('cats')).toBeNull();
  });
});
