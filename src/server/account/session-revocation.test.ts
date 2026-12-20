import { describe, expect, it, vi } from 'vitest';
import {
  createSessionRevocationChecker,
  fetchUserStatusViaService,
  forgetSessionStatus,
  isSessionTokenRevoked,
  persistSessionRevocation,
  revokeSessionToken,
  type UserStatus,
} from './session-revocation';

const serviceRpc = vi.fn();
vi.mock('../service-db', () => ({
  serviceRpc: (...args: unknown[]) => serviceRpc(...args),
  serviceTable: vi.fn(),
}));

const T0 = Date.parse('2026-09-29T12:00:00Z');
const issuedHourAgo = T0 / 1000 - 3600;

function checkerWith(status: UserStatus, now: () => number = () => T0) {
  const fetchStatus = vi.fn(async () => status);
  return {
    fetchStatus,
    checker: createSessionRevocationChecker({ fetchStatus, ttlMs: 60_000, now }),
  };
}

describe('session revocation', () => {
  it('conta ativa sem revogação → válida', async () => {
    const { checker } = checkerWith({ isActive: true, sessionsRevokedAt: null });
    expect(await checker.isRevoked('u1', issuedHourAgo)).toBe(false);
  });

  it('conta inativa ou inexistente → revogada', async () => {
    const inactive = checkerWith({ isActive: false, sessionsRevokedAt: null }).checker;
    const missing = checkerWith(null).checker;
    expect(await inactive.isRevoked('u1', issuedHourAgo)).toBe(true);
    expect(await missing.isRevoked('u1', issuedHourAgo)).toBe(true);
  });

  it('token emitido antes da revogação → revogado; depois → válido', async () => {
    const revokedAt = new Date(T0 - 30 * 60_000).toISOString();
    const { checker } = checkerWith({ isActive: true, sessionsRevokedAt: revokedAt });
    expect(await checker.isRevoked('u1', issuedHourAgo)).toBe(true);
    expect(await checker.isRevoked('u1', T0 / 1000 - 60)).toBe(false);
  });

  it('cacheia por usuário durante o TTL', async () => {
    let now = T0;
    const { checker, fetchStatus } = checkerWith(
      { isActive: true, sessionsRevokedAt: null },
      () => now
    );
    await checker.isRevoked('u1', issuedHourAgo);
    await checker.isRevoked('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    now += 61_000;
    await checker.isRevoked('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });

  it('requisições simultâneas do mesmo usuário compartilham uma consulta só', async () => {
    const { checker, fetchStatus } = checkerWith({ isActive: true, sessionsRevokedAt: null });
    await Promise.all([1, 2, 3].map(() => checker.isRevoked('u1', issuedHourAgo)));
    expect(fetchStatus).toHaveBeenCalledTimes(1);
  });

  it('erro ao consultar → não derruba a sessão e não cacheia', async () => {
    const fetchStatus = vi.fn(async (): Promise<UserStatus> => {
      throw new Error('down');
    });
    const checker = createSessionRevocationChecker({ fetchStatus, now: () => T0 });
    expect(await checker.isRevoked('u1', issuedHourAgo)).toBe(false);
    await checker.isRevoked('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });
});

describe('session state (0122: refresh de permissões)', () => {
  it('permissões mudaram depois que o token as leu → refresh; depois do pv → ok', async () => {
    const changedAt = new Date(T0 - 10 * 60_000).toISOString();
    const { checker } = checkerWith({
      isActive: true,
      sessionsRevokedAt: null,
      permsChangedAt: changedAt,
    });
    expect(await checker.stateOf('u1', issuedHourAgo)).toBe('refresh');
    // reemitido com pv depois da mudança (iat continua o do login)
    expect(await checker.stateOf('u1', issuedHourAgo, T0 / 1000 - 1.5)).toBe('ok');
  });

  it('revogação vence o refresh', async () => {
    const at = new Date(T0 - 10 * 60_000).toISOString();
    const { checker } = checkerWith({ isActive: true, sessionsRevokedAt: at, permsChangedAt: at });
    expect(await checker.stateOf('u1', issuedHourAgo)).toBe('revoked');
  });

  it('forgetSessionStatus esquece o cache de todos os checkers do processo', async () => {
    const { checker, fetchStatus } = checkerWith({ isActive: true, sessionsRevokedAt: null });
    await checker.stateOf('u1', issuedHourAgo);
    await checker.stateOf('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    forgetSessionStatus('u1');
    await checker.stateOf('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenCalledTimes(2);
  });
});

describe('touch (0123: ver como usuário não mexe no last_seen_at)', () => {
  it('stateOf repassa touch ao fetchStatus (padrão true)', async () => {
    const { checker, fetchStatus } = checkerWith({ isActive: true, sessionsRevokedAt: null });
    await checker.stateOf('u1', issuedHourAgo, issuedHourAgo, { touch: false });
    expect(fetchStatus).toHaveBeenLastCalledWith('u1', { touch: false });
    checker.forget('u1');
    await checker.stateOf('u1', issuedHourAgo);
    expect(fetchStatus).toHaveBeenLastCalledWith('u1', { touch: true });
  });

  it('fetchUserStatusViaService envia p_touch (padrão true)', async () => {
    serviceRpc.mockImplementation(
      async () => new Response(JSON.stringify({ is_active: true }), { status: 200 })
    );
    await fetchUserStatusViaService('u1', { touch: false });
    expect(serviceRpc).toHaveBeenLastCalledWith(
      'fn_auth__session_status',
      { p_user: 'u1', p_touch: false },
      'auth'
    );
    await fetchUserStatusViaService('u1');
    expect(serviceRpc).toHaveBeenLastCalledWith(
      'fn_auth__session_status',
      { p_user: 'u1', p_touch: true },
      'auth'
    );
  });
});

describe('falha na consulta: último estado conhecido', () => {
  it('conta já sabida bloqueada continua revogada com o banco fora (dentro do maxStale)', async () => {
    let now = T0;
    let down = false;
    const fetchStatus = vi.fn(async (): Promise<UserStatus> => {
      if (down) throw new Error('down');
      return { isActive: false, sessionsRevokedAt: null };
    });
    const checker = createSessionRevocationChecker({
      fetchStatus,
      ttlMs: 5_000,
      maxStaleMs: 60_000,
      now: () => now,
    });
    expect(await checker.isRevoked('u-stale', issuedHourAgo)).toBe(true);
    down = true;
    now += 10_000; // TTL venceu, consulta falha → usa o último estado
    expect(await checker.isRevoked('u-stale', issuedHourAgo)).toBe(true);
    now += 60_000; // passou do maxStale → sem estado confiável, deixa passar
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await checker.isRevoked('u-stale', issuedHourAgo)).toBe(false);
  });
});

describe('logout: revogar a sessão atual', () => {
  it('só a sessão (usuário + iat) do logout cai; outra sessão do mesmo usuário segue', async () => {
    const { checker, fetchStatus } = checkerWith({ isActive: true, sessionsRevokedAt: null });
    const iat = T0 / 1000 - 120;
    revokeSessionToken('u-logout', iat, T0 / 1000 + 3600, T0);
    expect(isSessionTokenRevoked('u-logout', iat, T0)).toBe(true);
    expect(await checker.isRevoked('u-logout', iat)).toBe(true);
    expect(await checker.isRevoked('u-logout', iat + 30)).toBe(false);
    expect(fetchStatus).toHaveBeenCalledTimes(1);
  });

  it('a entrada some quando o token venceria de qualquer jeito', () => {
    revokeSessionToken('u-exp', 100, T0 / 1000 + 60, T0);
    expect(isSessionTokenRevoked('u-exp', 100, T0 + 59_000)).toBe(true);
    expect(isSessionTokenRevoked('u-exp', 100, T0 + 61_000)).toBe(false);
    revokeSessionToken('u-velho', 100, T0 / 1000 - 1, T0); // já vencido: nem entra
    expect(isSessionTokenRevoked('u-velho', 100, T0)).toBe(false);
  });

  it('sessão encerrada no logout e gravada no banco (R8-3) → revogada; outra sessão segue', async () => {
    const { checker } = checkerWith({
      isActive: true,
      sessionsRevokedAt: null,
      revokedIats: [Math.floor(issuedHourAgo)],
    });
    expect(await checker.stateOf('u-r8', issuedHourAgo)).toBe('revoked');
    expect(await checker.stateOf('u-r8', issuedHourAgo + 60)).toBe('ok');
  });

  it('fetchUserStatusViaService lê as sessões encerradas do banco', async () => {
    serviceRpc.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          is_active: true,
          sessions_revoked_at: null,
          encerradas: [123, '456', 'x'],
        }),
        { status: 200 }
      )
    );
    const st = await fetchUserStatusViaService('u-r8b');
    expect(st?.revokedIats).toEqual([123, 456]);
  });

  it('persistSessionRevocation grava usuário, iat e validade no banco', async () => {
    serviceRpc.mockReset();
    serviceRpc.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await persistSessionRevocation('u-r8c', 1000.7, T0 / 1000 + 60, T0);
    expect(serviceRpc).toHaveBeenCalledWith(
      'fn_auth__sessao_encerrar',
      { p_user: 'u-r8c', p_iat: 1000, p_ate: new Date(T0 + 60_000).toISOString() },
      'auth'
    );
  });

  it('persistSessionRevocation não grava token já vencido nem quebra se o banco falhar', async () => {
    serviceRpc.mockReset();
    await persistSessionRevocation('u-r8d', 1000, T0 / 1000 - 1, T0);
    expect(serviceRpc).not.toHaveBeenCalled();
    serviceRpc.mockRejectedValueOnce(new Error('fora do ar'));
    await expect(
      persistSessionRevocation('u-r8d', 1000, T0 / 1000 + 60, T0)
    ).resolves.toBeUndefined();
  });
});
