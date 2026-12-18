import jwt from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getServiceAuthHeader } from './auth';
import { hasServiceAccess, serviceTable, ServiceUnavailableError } from './service-db';

const CHAVES = ['POSTGREST_SERVICE_TOKEN', 'POSTGREST_SERVICE_JWT', 'PGRST_JWT_SECRET', 'JWT_SECRET'];
const ORIGINAIS = CHAVES.map((chave) => [chave, process.env[chave]] as const);
const SEGREDO = 's'.repeat(48);

beforeEach(() => {
  for (const chave of CHAVES) delete process.env[chave];
  process.env.POSTGREST_SERVICE_TOKEN = 'tok';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('[]', { status: 200 }))
  );
});

afterEach(() => {
  for (const [chave, valor] of ORIGINAIS) {
    if (valor === undefined) delete process.env[chave];
    else process.env[chave] = valor;
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const assinado = () => {
  const header = getServiceAuthHeader() as string;
  return jwt.verify(header.replace('Bearer ', ''), SEGREDO) as {
    role: string;
    iat: number;
    exp: number;
  };
};

describe('service-db', () => {
  it('sem token e sem segredo: hasServiceAccess false e serviceTable lança ServiceUnavailableError', async () => {
    delete process.env.POSTGREST_SERVICE_TOKEN;
    expect(hasServiceAccess()).toBe(false);
    await expect(serviceTable('/users')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('envia o token de serviço e o schema pedido', async () => {
    await serviceTable('/users?select=uid', { schema: 'auth' });
    const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer tok');
    expect(headers.get('Accept-Profile')).toBe('auth');
    expect(headers.get('Content-Profile')).toBe('auth');
  });

  it('sem token fixo, assina um token service_role que expira em 5 minutos', () => {
    delete process.env.POSTGREST_SERVICE_TOKEN;
    process.env.PGRST_JWT_SECRET = SEGREDO;
    const claims = assinado();
    expect(claims.role).toBe('service_role');
    expect(claims.exp - claims.iat).toBe(300);
    expect(hasServiceAccess()).toBe(true);
  });

  it('reaproveita o token e gera outro perto de vencer', () => {
    vi.useFakeTimers({ now: new Date('2027-01-07T12:00:00Z') });
    delete process.env.POSTGREST_SERVICE_TOKEN;
    process.env.PGRST_JWT_SECRET = SEGREDO;
    const primeiro = getServiceAuthHeader();
    vi.advanceTimersByTime(60_000);
    expect(getServiceAuthHeader()).toBe(primeiro);
    vi.advanceTimersByTime(200_000);
    expect(getServiceAuthHeader()).not.toBe(primeiro);
  });

  it('token fixo, se configurado, continua valendo', () => {
    process.env.PGRST_JWT_SECRET = SEGREDO;
    expect(getServiceAuthHeader()).toBe('Bearer tok');
  });
});
