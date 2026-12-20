import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// `image/config` lê o kizuna.config.json do projeto (alias `@/`), que não existe nos testes do core.
vi.mock('./image/config', () => ({ projectThumbPreset: { name: 'xl', side: 480, quality: 65 } }));
vi.mock('./postrest/conn', () => ({ pgrstTable: vi.fn() }));

import { pgrstTable } from './postrest/conn';
import { getStorageService } from './storage-service';

const SECRET = 'segredo-de-teste-com-mais-de-32-caracteres!!';
const EU = '11111111-2222-3333-4444-555555555555';
const ARQ = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function bearer(payload: Record<string, unknown>, secret = SECRET) {
  return `Bearer ${jwt.sign({ tenant_id: EU, role: 'auth_user', ...payload }, secret, { algorithm: 'HS256' })}`;
}

const table = vi.mocked(pgrstTable);

/** Query string do único GET /files feito. */
function queryFeita(): URLSearchParams {
  expect(table).toHaveBeenCalledTimes(1);
  const path = String(table.mock.calls[0][0]);
  return new URLSearchParams(path.slice(path.indexOf('?') + 1));
}

describe('listFiles — listagem aberta só dos próprios arquivos (B-06)', () => {
  beforeEach(() => {
    process.env.PGRST_JWT_SECRET = SECRET;
    table.mockReset();
    table.mockResolvedValue(Response.json([]));
  });

  it('logado comum listando por finalidade: força uid=eq.<eu>', async () => {
    await getStorageService().listFiles({
      authHeader: bearer({ user_id: EU }),
      purpose: 'ticket_attachment',
      limit: 200,
    });
    const q = queryFeita();
    expect(q.get('uid')).toBe(`eq.${EU}`);
    expect(q.get('purpose')).toBe('eq.ticket_attachment');
  });

  it('ids inválidos não abrem a listagem: continua presa no próprio uid', async () => {
    await getStorageService().listFiles({ authHeader: bearer({ user_id: EU }), ids: ['x', '1'] });
    const q = queryFeita();
    expect(q.has('id')).toBe(false);
    expect(q.get('uid')).toBe(`eq.${EU}`);
  });

  it('com ids válidos quem decide é a RLS (moderador abre anexos da demanda)', async () => {
    await getStorageService().listFiles({ authHeader: bearer({ user_id: EU }), ids: [ARQ] });
    const q = queryFeita();
    expect(q.get('id')).toBe(`in.(${ARQ})`);
    expect(q.has('uid')).toBe(false);
  });

  it('root lista tudo', async () => {
    await getStorageService().listFiles({ authHeader: bearer({ user_id: EU, is_root: true }), purpose: 'avatar' });
    expect(queryFeita().has('uid')).toBe(false);
  });

  it('token adulterado (assinatura errada) não vira root: sem identidade, lista vazia sem consultar', async () => {
    const items = await getStorageService().listFiles({
      authHeader: bearer({ user_id: EU, is_root: true }, 'outro-segredo-qualquer-com-32-caracteres'),
      purpose: 'document',
    });
    expect(items).toEqual([]);
    expect(table).not.toHaveBeenCalled();
  });
});
