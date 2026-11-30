import { describe, expect, it, vi } from 'vitest';
import {
  createSessionRevocationChecker,
  fetchUserStatusViaService,
  forgetSessionStatus,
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
