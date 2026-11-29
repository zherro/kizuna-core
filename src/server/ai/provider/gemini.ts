/**
 * `GeminiProvider` — implementação de `AiProvider` sobre a API `generateContent` do Gemini v1beta.
 *
 * Corpo (fetch → `res.ok` → `isRecoverableAiError` → parse `candidates[0].content.parts` →
 * `JSON.parse`) extraído de `src/lib/server/ai/anuncio-agent/index.ts` (app consumidor) e
 * parametrizado por `AiStructuredRequest` + `{ apiKey, model }` do construtor. Sem leitura de env
 * aqui — quem resolve env/model é o `resolveProvider` (Task 5).
 */

import { AiUnavailableError, isRecoverableAiError } from '../errors';
import type { AiProvider, AiStructuredRequest, AiStructuredResult } from './types';

type GeminiPart = { text?: string; thought?: boolean };

/** Orçamento de raciocínio padrão (sem `thinking: 'off'`) — o comportamento de sempre. */
const DEFAULT_THINKING_BUDGET = 512;

/**
 * `thinkingConfig` do pedido. Cada família aceita uma forma, e a errada dá 400:
 * - Gemini 3.x: `thinkingLevel` (`minimal` no flash/flash-lite; o pro não desce de `low`).
 *   `thinkingBudget: 0` aqui é rejeitado ("invalid argument") — medido em 2026-11.
 * - Gemini 2.5: `thinkingBudget: 0` desliga no flash/flash-lite; o pro não desliga (mínimo 128).
 * - Modelos sem raciocínio (2.0, 1.5): sem `thinkingConfig`.
 */
export function geminiThinkingConfig(
  model: string,
  thinking: AiStructuredRequest['thinking']
): Record<string, unknown> | undefined {
  if (thinking !== 'off') return { thinkingBudget: DEFAULT_THINKING_BUDGET };
  const m = model.toLowerCase();
  const pro = /-pro\b/.test(m);
  if (/gemini-3/.test(m)) return { thinkingLevel: pro ? 'low' : 'minimal' };
  if (/gemini-2\.5/.test(m)) return { thinkingBudget: pro ? 128 : 0 };
  return undefined;
}

export class GeminiProvider implements AiProvider {
  readonly id = 'gemini' as const;

  readonly model: string;

  constructor(private readonly opts: { apiKey: string; model: string }) {
    this.model = opts.model;
  }

  async generateStructured(req: AiStructuredRequest): Promise<Record<string, unknown>> {
    return (await this.generateStructuredWithUsage(req)).output;
  }

  private async call(
    req: AiStructuredRequest,
    thinkingConfig: Record<string, unknown> | undefined,
    signal: AbortSignal
  ): Promise<Response> {
    const { apiKey, model } = this.opts;
    try {
      return await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.systemPrompt }] },
            contents: req.contents,
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: req.schema,
              temperature: req.temperature ?? 0.2,
              ...(thinkingConfig ? { thinkingConfig } : {}),
            },
          }),
        }
      );
    } catch (cause) {
      throw new AiUnavailableError('Falha ao chamar o Gemini (timeout ou rede).', { cause });
    }
  }

  async generateStructuredWithUsage(req: AiStructuredRequest): Promise<AiStructuredResult> {
    const { model } = this.opts;
    // Um prazo só para a chamada inteira (inclusive a 2ª tentativa sem `thinkingConfig`).
    const signal = AbortSignal.timeout(req.timeoutMs);
    const thinkingConfig = geminiThinkingConfig(model, req.thinking);

    let res = await this.call(req, thinkingConfig, signal);
    // Modelo que não aceita a forma de `thinkingConfig` pedida responde 400 — tenta de novo sem
    // ela (o padrão do modelo) em vez de derrubar a IA da tela.
    if (res.status === 400 && thinkingConfig && req.thinking === 'off') {
      res = await this.call(req, undefined, signal);
    }

    const data = (await res.json().catch(() => null)) as {
      candidates?: { content?: { parts?: GeminiPart[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      const message = data?.error?.message ?? `Gemini respondeu ${res.status}.`;
      if (isRecoverableAiError(new Error(message))) throw new AiUnavailableError(message);
      throw new Error(message);
    }

    const raw =
      data?.candidates?.[0]?.content?.parts
        ?.filter((p) => !p?.thought)
        .map((p) => String(p?.text ?? ''))
        .join('')
        .trim() ?? '';

    const um = data?.usageMetadata;
    const usage = um
      ? {
          tokensIn: Number(um.promptTokenCount ?? 0) || 0,
          tokensOut: Number(um.candidatesTokenCount ?? 0) || 0,
        }
      : undefined;

    try {
      return { output: JSON.parse(raw) as Record<string, unknown>, usage, model };
    } catch {
      throw new AiUnavailableError('Resposta da IA em formato inesperado.');
    }
  }
}
