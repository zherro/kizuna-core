import { describe, expect, it, beforeEach, vi } from 'vitest';
import { GeminiProvider, geminiThinkingConfig } from './gemini';
import { NotImplementedProvider } from './not-implemented';
import { AiUnavailableError } from '../errors';

const okBody = { candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] };
const req = { systemPrompt: 's', contents: [], schema: {}, timeoutMs: 1000 };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

describe('GeminiProvider', () => {
  it('200 → objeto parseado', async () => {
    (fetch as any).mockResolvedValue({ ok: true, json: async () => okBody });
    const p = new GeminiProvider({ apiKey: 'k', model: 'm' });
    expect(await p.generateStructured(req)).toEqual({ a: 1 });
  });

  it('429 → AiUnavailableError (/quota/)', async () => {
    (fetch as any).mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: { message: 'quota exceeded' } }),
    });
    const p = new GeminiProvider({ apiKey: 'k', model: 'm' });
    await expect(p.generateStructured(req)).rejects.toThrow(/quota/);
    await expect(p.generateStructured(req)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it('corpo não-JSON → AiUnavailableError (/inesperado/i)', async () => {
    (fetch as any).mockResolvedValue({
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'xoxo' }] } }] }),
    });
    const p = new GeminiProvider({ apiKey: 'k', model: 'm' });
    await expect(p.generateStructured(req)).rejects.toThrow(/inesperado/i);
  });
});

describe('raciocínio (thinking)', () => {
  it('padrão: orçamento de 512 (o de sempre)', () => {
    expect(geminiThinkingConfig('gemini-3.6-flash', undefined)).toEqual({ thinkingBudget: 512 });
  });

  it("'off' usa a forma que cada família aceita", () => {
    // Gemini 3: thinkingBudget 0 dá 400 — vale thinkingLevel
    expect(geminiThinkingConfig('gemini-3.6-flash', 'off')).toEqual({ thinkingLevel: 'minimal' });
    expect(geminiThinkingConfig('gemini-3.5-flash-lite', 'off')).toEqual({ thinkingLevel: 'minimal' });
    expect(geminiThinkingConfig('gemini-3-pro', 'off')).toEqual({ thinkingLevel: 'low' });
    expect(geminiThinkingConfig('gemini-2.5-flash', 'off')).toEqual({ thinkingBudget: 0 });
    expect(geminiThinkingConfig('gemini-2.5-pro', 'off')).toEqual({ thinkingBudget: 128 });
    expect(geminiThinkingConfig('gemini-2.0-flash', 'off')).toBeUndefined();
  });

  it("'off' manda o thinkingConfig no corpo", async () => {
    (fetch as any).mockResolvedValue({ ok: true, status: 200, json: async () => okBody });
    const p = new GeminiProvider({ apiKey: 'k', model: 'gemini-3.6-flash' });
    await p.generateStructured({ ...req, thinking: 'off' });
    const body = JSON.parse((fetch as any).mock.calls[0][1].body);
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
  });

  it("400 com 'off' → tenta de novo sem thinkingConfig", async () => {
    (fetch as any)
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'Request contains an invalid argument.' } }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => okBody });
    const p = new GeminiProvider({ apiKey: 'k', model: 'gemini-3.6-flash' });
    expect(await p.generateStructured({ ...req, thinking: 'off' })).toEqual({ a: 1 });
    expect((fetch as any).mock.calls).toHaveLength(2);
    const second = JSON.parse((fetch as any).mock.calls[1][1].body);
    expect(second.generationConfig.thinkingConfig).toBeUndefined();
  });
});

describe('NotImplementedProvider', () => {
  it('sempre lança blocked', async () => {
    await expect(new NotImplementedProvider('openai').generateStructured()).rejects.toMatchObject({
      reason: 'blocked',
    });
  });
});
