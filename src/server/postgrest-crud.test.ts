import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/resources', () => ({ postgrestResources: {}, postgrestRpcs: {} }));
vi.mock('./auth', () => ({ getAuthHeaderFromCookies: vi.fn(), getSession: vi.fn() }));
vi.mock('./postrest/conn', () => ({ pgrstRpc: vi.fn(), pgrstTable: vi.fn() }));

import { postgrestResources } from '@/lib/server/resources';
import { pgrstTable } from './postrest/conn';
import {
  listResource,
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
    expect(await orFor('42')).toBe(
      '(title.ilike."*42*",description.ilike."*42*",code.eq.42)'
    );
  });

  it('só asteriscos/espaços → sem filtro', async () => {
    expect(await orFor(' ** ')).toBeNull();
  });
});
