import { describe, expect, it, vi, beforeEach } from 'vitest';

const readSystemConfig = vi.fn();
const generateStructured = vi.fn();
vi.mock('./system-config', () => ({ readSystemConfig: (k: string) => readSystemConfig(k) }));
vi.mock('./provider/resolve', () => ({
  resolveProvider: async () => ({ id: 'gemini', generateStructured }),
}));

import { registerSkill, runSkill, setSkillRunner } from './index';

const skill = {
  key: 'demo',
  context: 'demo',
  loadContext: vi.fn(async () => ({ tax: 'T' })),
  buildPrompt: (i: unknown, l: unknown) => ({ systemPrompt: 'sp', contents: [i, l] }),
  schema: {},
  validate: (raw: Record<string, unknown>) => ({ clean: raw.x }),
};

describe('runSkill', () => {
  beforeEach(() => {
    readSystemConfig.mockReset();
    generateStructured.mockReset();
    skill.loadContext.mockClear();
    registerSkill(skill as never);
  });

  it('roda a pipeline e devolve output validado', async () => {
    readSystemConfig.mockResolvedValue({}); // contexts vazio → default-on
    generateStructured.mockResolvedValue({ x: 42 });
    const { output } = await runSkill('demo', { q: 1 }, { userId: 'u', tenantId: 't' });
    expect(output).toEqual({ clean: 42 });
    expect(skill.loadContext).toHaveBeenCalled();
  });

  it('prazo e raciocínio vêm da skill (thinking off, timeoutMs próprio)', async () => {
    readSystemConfig.mockResolvedValue({});
    generateStructured.mockResolvedValue({ x: 1 });
    registerSkill({ ...skill, key: 'rapida', thinking: 'off', timeoutMs: 9000 } as never);
    const r = await runSkill('rapida', {}, { userId: 'u', tenantId: 't' });
    const req = generateStructured.mock.calls[0][0];
    expect(req.timeoutMs).toBe(9000);
    expect(req.thinking).toBe('off');
    expect(typeof r.durationMs).toBe('number');
  });

  it('sem nada na skill: AI_TIMEOUT_MS (18 s) e raciocínio padrão', async () => {
    readSystemConfig.mockResolvedValue({});
    generateStructured.mockResolvedValue({ x: 1 });
    await runSkill('demo', {}, { userId: 'u', tenantId: 't' });
    const req = generateStructured.mock.calls[0][0];
    expect(req.timeoutMs).toBe(18000);
    expect(req.thinking).toBeUndefined();
  });

  it('contexto desligado → AiUnavailableError blocked', async () => {
    readSystemConfig.mockResolvedValue({ demo: false });
    await expect(runSkill('demo', {}, { userId: 'u', tenantId: 't' })).rejects.toMatchObject({
      reason: 'blocked',
    });
  });

  it('skill não registrada → erro', async () => {
    await expect(runSkill('zzz', {}, { userId: 'u', tenantId: 't' })).rejects.toThrow(/zzz/);
  });

  it('rate limit estourado → AiRateLimitedError com retryAfterSec', async () => {
    readSystemConfig.mockResolvedValue({});
    registerSkill({ ...skill, key: 'rl', rateLimit: { max: 0, windowMs: 5000 } } as never);
    await expect(runSkill('rl', {}, { userId: 'u', tenantId: 't' })).rejects.toMatchObject({
      name: 'AiRateLimitedError',
      reason: 'transient',
      retryAfterSec: 5,
    });
  });

  it('com executor do app registrado, delega a ele e não toca no provedor', async () => {
    const runner = vi.fn(async () => ({ output: 'app', provider: 'p', model: 'm', usage: null }));
    const ctx = { userId: 'u', tenantId: 't' };
    setSkillRunner(runner);
    try {
      const r = await runSkill('demo', { q: 1 }, ctx, { temperature: 0.6 });
      expect(r.output).toBe('app');
      expect(runner).toHaveBeenCalledWith(skill, { q: 1 }, ctx, { temperature: 0.6 });
      expect(generateStructured).not.toHaveBeenCalled();
      await expect(runSkill('zzz', {}, ctx)).rejects.toThrow(/zzz/);
      expect(runner).toHaveBeenCalledTimes(1);
    } finally {
      setSkillRunner(null);
    }
    readSystemConfig.mockResolvedValue({});
    generateStructured.mockResolvedValue({ x: 7 });
    expect((await runSkill('demo', {}, ctx)).output).toEqual({ clean: 7 });
  });
});
