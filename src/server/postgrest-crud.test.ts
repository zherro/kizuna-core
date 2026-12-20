import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/resources', () => ({ postgrestResources: {}, postgrestRpcs: {} }));
vi.mock('./auth', () => ({ getAuthHeaderFromCookies: vi.fn(), getSession: vi.fn() }));
vi.mock('./postrest/conn', () => ({ pgrstRpc: vi.fn(), pgrstTable: vi.fn() }));

import { postgrestResources } from '@/lib/server/resources';
import { pgrstTable } from './postrest/conn';
import {
  allowedFilterColumns,
  listResource,
  parsePgError,
  normalizeSearchTerm,
  pickToggleInput,
  quotePostgrestValue,
} from './postgrest-crud';

const config = {
  table: 'services',
  select: '*',
  primaryKey: 'id',
  searchableColumns: [],
  toggleFields: ['active'],
};

describe('pickToggleInput', () => {
  it('corpo só com campo de toggle booleano passa direto', () => {
    expect(pickToggleInput(config, { active: false })).toEqual({ active: false });
  });

  it('qualquer outra chave, valor não booleano ou corpo vazio cai no fluxo normal', () => {
    expect(pickToggleInput(config, { active: false, status: 'active' })).toBeNull();
    expect(pickToggleInput(config, { active: 'false' })).toBeNull();
    expect(pickToggleInput(config, {})).toBeNull();
    expect(pickToggleInput({ ...config, toggleFields: undefined }, { active: true })).toBeNull();
  });
});

/**
 * Divide o conteúdo de `or=(...)` nas cláusulas de topo, como o PostgREST faz: vírgula fora de
 * aspas e de parênteses separa; dentro de aspas, `\\` escapa o próximo caractere.
 */
function topLevelClauses(orValue: string): string[] {
  expect(orValue.startsWith('(') && orValue.endsWith(')')).toBe(true);
  const inner = orValue.slice(1, -1);
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (quoted) {
      if (c === '\\') {
        cur += c + (inner[i + 1] ?? '');
        i++;
        continue;
      }
      if (c === '"') quoted = false;
      cur += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  expect(quoted).toBe(false);
  expect(depth).toBe(0);
  out.push(cur);
  return out;
}

describe('busca: filtro or=(...) do PostgREST', () => {
  it('quotePostgrestValue cita e escapa aspas e barra invertida', () => {
    expect(quotePostgrestValue('*abc*')).toBe('"*abc*"');
    expect(quotePostgrestValue('a"b')).toBe('"a\\"b"');
    expect(quotePostgrestValue('a\\b')).toBe('"a\\\\b"');
  });

  it('normalizeSearchTerm tira o curinga do usuário, controle e limita o tamanho', () => {
    expect(normalizeSearchTerm('  ab*c  ')).toBe('abc');
    expect(normalizeSearchTerm('a\u0000b')).toBe('a b');
    expect(normalizeSearchTerm('x'.repeat(500))).toHaveLength(100);
  });

  const tableMock = vi.mocked(pgrstTable);
  (postgrestResources as Record<string, unknown>).busca = {
    table: 'services',
    select: '*',
    primaryKey: 'id',
    searchableColumns: ['title', 'description'],
    searchableNumericColumns: ['code'],
    listRequiresAuth: false,
  };

  async function orFor(search: string): Promise<string | null> {
    tableMock.mockReset();
    tableMock.mockResolvedValue(
      new Response('[]', { status: 200, headers: { 'content-range': '*/0' } })
    );
    const url = `http://x/api/busca?search=${encodeURIComponent(search)}`;
    await listResource('busca', new Request(url));
    const path = String(tableMock.mock.calls[0]![0]);
    return new URLSearchParams(path.split('?')[1]).get('or');
  }

  it.each([
    'a),id.gt.0,(title.ilike.*',
    'x,owner_id.not.is.null',
    'a"),id.gt.0,("',
    'a\\"),id.gt.0,(title.ilike."',
    'and(id.gt.0)',
    'a.b:c;d',
  ])('termo malicioso %s não cria cláusula nova', async (term) => {
    const or = await orFor(term);
    expect(or).not.toBeNull();
    const clauses = topLevelClauses(or!);
    expect(clauses).toHaveLength(2);
    // Cada cláusula é UM valor entre aspas do começo ao fim (nada escapa das aspas).
    const quoted = '"(?:[^"\\\\]|\\\\.)*"';
    expect(clauses[0]).toMatch(new RegExp(`^title\\.ilike\\.${quoted}$`));
    expect(clauses[1]).toMatch(new RegExp(`^description\\.ilike\\.${quoted}$`));
  });

  it('termo comum continua buscando com curinga; número também procura nas colunas numéricas', async () => {
    expect(await orFor('pintor')).toBe('(title.ilike."*pintor*",description.ilike."*pintor*")');
    expect(await orFor('42')).toBe('(title.ilike."*42*",description.ilike."*42*",code.eq.42)');
  });

  it('só asteriscos/espaços → sem filtro', async () => {
    expect(await orFor(' ** ')).toBeNull();
  });
});

describe('erros do PostgREST não vazam texto do banco (R3-3)', () => {
  const tableMock = vi.mocked(pgrstTable);
  (postgrestResources as Record<string, unknown>).cats = {
    table: 'categories',
    select: 'id,name',
    primaryKey: 'id',
    searchableColumns: [],
    defaultOrder: 'name',
    listRequiresAuth: false,
    softDeleteField: 'deleted',
  };

  function pgError(status: number, body: unknown) {
    tableMock.mockReset();
    tableMock.mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    );
  }

  it('coluna inexistente: status mantido, mensagem genérica, sem details', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    pgError(400, {
      code: '42703',
      message: 'column categories.xyz does not exist',
      details: null,
      hint: null,
    });
    const res = await listResource(
      'cats',
      new Request('http://x/api/resources/cats?filter.name=a')
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ message: 'Não deu para concluir. Tente de novo.' });
    expect(JSON.stringify(body)).not.toContain('categories');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('erro levantado pelo app (P0001) mantém a frase e o detail', () => {
    expect(
      parsePgError({ code: 'P0001', message: 'Escolha uma cidade atendida.', details: 'x' })
    ).toEqual({ message: 'Escolha uma cidade atendida.', code: 'P0001', details: 'x' });
  });

  it('unique (23505) vira frase amigável com code e nome da constraint, sem os valores', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const out = parsePgError({
      code: '23505',
      message: 'duplicate key value violates unique constraint "users_email_key"',
      details: 'Key (email)=(outra@pessoa.com) already exists.',
    });
    expect(out).toEqual({
      message: 'Já existe um registro com esse valor. Verifique os campos que precisam ser únicos.',
      code: '23505',
      constraint: 'users_email_key',
    });
    expect(
      parsePgError({
        code: '23505',
        message: 'duplicate key value violates unique constraint "pages_slug_key"',
      }).message
    ).toMatch(/slug/);
    // RAISE ... USING ERRCODE = 'unique_violation' de função nossa: frase própria passa.
    expect(parsePgError({ code: '23505', message: 'Você já avaliou este serviço.' }).message).toBe(
      'Você já avaliou este serviço.'
    );
    warn.mockRestore();
  });

  it('check (23514) devolve a constraint para a tela escolher a frase; RLS (42501) genérica', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      parsePgError({
        code: '23514',
        message:
          'new row for relation "ad_campaigns" violates check constraint "ad_campaigns_daily_chk"',
        details: 'Failing row contains (1, 2, 3).',
      })
    ).toEqual({
      message: 'Algum valor não é aceito. Confira os campos e tente de novo.',
      code: '23514',
      constraint: 'ad_campaigns_daily_chk',
    });
    expect(
      parsePgError({
        code: '42501',
        message: 'new row violates row-level security policy for table "x"',
      })
    ).toEqual({ message: 'Você não tem permissão para fazer isso.', code: '42501' });
    warn.mockRestore();
  });
});

describe('filtros e ordenação do cliente (R3-3)', () => {
  const tableMock = vi.mocked(pgrstTable);
  (postgrestResources as Record<string, unknown>).itens = {
    table: 'itens',
    select: 'id,name',
    primaryKey: 'id',
    searchableColumns: [],
    defaultOrder: 'name',
    listRequiresAuth: false,
    softDeleteField: 'deleted',
    filterableColumns: ['city', 'created_at'],
  };

  async function queryFor(qs: string): Promise<URLSearchParams> {
    tableMock.mockReset();
    tableMock.mockResolvedValue(
      new Response('[]', { status: 200, headers: { 'content-range': '*/0' } })
    );
    await listResource('itens', new Request(`http://x/api/resources/itens?${qs}`));
    return new URLSearchParams(String(tableMock.mock.calls[0]![0]).split('?')[1]);
  }

  it('filter.<softDeleteField> não traz o que foi apagado', async () => {
    const q = await queryFor('filter.deleted=true');
    expect(q.getAll('deleted')).toEqual(['eq.false']);
  });

  it('nomes fora de ^[a-z_][a-z0-9_]*$ ou parâmetros do PostgREST são ignorados', async () => {
    const q = await queryFor(
      'filter.select=*&filter.or=(id.gt.0)&filter.Name=x&filter.a%2Cb=1&filter_cs.x-y=%7B1%7D&filter.city=cuiaba'
    );
    expect(q.get('select')).toBe('id,name');
    expect(q.get('or')).toBeNull();
    expect(q.has('Name')).toBe(false);
    expect(q.has('a,b')).toBe(false);
    expect(q.has('x-y')).toBe(false);
    expect(q.get('city')).toBe('eq.cuiaba');
  });

  it('orderBy inválido cai na ordem padrão', async () => {
    expect((await queryFor('orderBy=name;drop')).get('order')).toBe('name.asc,id.asc');
    expect((await queryFor('orderBy=created_at&orderDirection=desc')).get('order')).toBe(
      'created_at.desc,id.desc'
    );
  });
});

describe('filtro/ordenação só por coluna liberada (R6-7)', () => {
  const tableMock = vi.mocked(pgrstTable);
  (postgrestResources as Record<string, unknown>).avaliacoes = {
    table: 'reviews',
    select:
      'id,domain,reference_id,rating,author_name:author_name_publico,created_at::text,extras->>codigo,review_tag_links(tag_slug_snapshot),dono:profiles!fk(nome)',
    primaryKey: 'id',
    searchableColumns: ['comment'],
    defaultOrder: 'created_at.desc',
    listRequiresAuth: false,
    softDeleteField: 'deleted',
    filterableColumns: ['tenant_id'],
  };
  (postgrestResources as Record<string, unknown>).tudo = {
    table: 'tudo',
    select: '*',
    primaryKey: 'id',
    searchableColumns: [],
    listRequiresAuth: false,
  };

  async function call(resource: string, qs: string) {
    tableMock.mockReset();
    tableMock.mockResolvedValue(
      new Response('[]', { status: 200, headers: { 'content-range': '*/0' } })
    );
    return listResource(resource, new Request(`http://x/api/resources/${resource}?${qs}`));
  }

  it('allowedFilterColumns: colunas reais do select + busca, PK, soft delete, ordem e extras', () => {
    const allowed = allowedFilterColumns(
      (postgrestResources as Record<string, never>).avaliacoes
    );
    expect([...(allowed ?? [])].sort()).toEqual(
      [
        'author_name_publico',
        'comment',
        'created_at',
        'deleted',
        'domain',
        'extras',
        'id',
        'rating',
        'reference_id',
        'tenant_id',
      ].sort()
    );
    // alias, embed e nome da relação não entram
    expect(allowed?.has('author_name')).toBe(false);
    expect(allowed?.has('review_tag_links')).toBe(false);
    expect(allowed?.has('dono')).toBe(false);
    expect(allowedFilterColumns((postgrestResources as Record<string, never>).tudo)).toBeNull();
  });

  it.each([
    'filter.author_name=Maria Silva',
    'filter.id_customer=00000000-0000-0000-0000-000000000001',
    'filter_cs.author_name={Maria}',
    'orderBy=id_customer',
  ])('coluna escondida (%s) → 400 sem consultar o banco', async (qs) => {
    const res = await call('avaliacoes', qs);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/não é permitido/);
    expect(tableMock).not.toHaveBeenCalled();
  });

  it('colunas liberadas passam', async () => {
    const res = await call(
      'avaliacoes',
      'filter.domain=service&filter.reference_id=7&filter.tenant_id=t1&filter.author_name_publico=Maria S.&orderBy=created_at'
    );
    expect(res.status).toBe(200);
    const q = new URLSearchParams(String(tableMock.mock.calls[0]![0]).split('?')[1]);
    expect(q.get('domain')).toBe('eq.service');
    expect(q.get('tenant_id')).toBe('eq.t1');
    expect(q.get('order')).toBe('created_at.asc,id.asc');
  });

  it('select "*" aceita qualquer coluna de nome simples', async () => {
    const res = await call('tudo', 'filter.qualquer=1&orderBy=outra');
    expect(res.status).toBe(200);
  });
});
