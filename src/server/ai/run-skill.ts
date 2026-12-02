import { AiRateLimitedError, AiUnavailableError } from './errors';
import { checkRateLimit } from './rate-limit';
import { readSystemConfig } from './system-config';
import { resolveProvider } from './provider/resolve';
import type { AiUsage } from './provider/types';
import { getSkill, type AiSkill, type AiSkillContext } from './skill';

/**
 * Orquestrador: resolve a skill, checa o toggle de contexto e o rate limit,
 * resolve o provedor, carrega contexto, monta o prompt, chama o provedor e
 * devolve a saída já validada pela skill.
 */
export interface RunSkillOptions {
  /** Override de provider/modelo/temperatura (ex.: vindo de `ai_prompts`). */
  provider?: string | null;
  model?: string | null;
  temperature?: number | null;
}

export interface RunSkillResult<O> {
  output: O;
  provider: string;
  model: string | null;
  usage: AiUsage | null;
  /** Tempo da chamada ao provedor (ms), sem contar carregar contexto — para medir e registrar. */
  durationMs?: number;
}

/**
 * Executor do app no lugar do pipeline daqui: recebe a skill já encontrada e cuida do resto (toggle
 * de contexto, rate limit, provedor, validação e registro). Não pode chamar `runSkill` de volta.
 */
export type SkillRunner = (
  skill: AiSkill,
  input: unknown,
  ctx: AiSkillContext,
  opts?: RunSkillOptions
) => Promise<RunSkillResult<unknown>>;

/** Em `globalThis`: o Next pode ter mais de uma cópia deste módulo no mesmo processo. */
const RUNNER_KEY = Symbol.for('@kizuna/core/ai/skill-runner');
const runnerStore = globalThis as unknown as Record<symbol, SkillRunner | null | undefined>;

/** Registra o executor do app. `null` volta ao comportamento padrão (Gemini/Claude daqui). */
export function setSkillRunner(runner: SkillRunner | null): void {
  runnerStore[RUNNER_KEY] = runner;
}

export async function runSkill<I, O>(
  skillKey: string,
  input: I,
  ctx: AiSkillContext,
  opts?: RunSkillOptions
): Promise<RunSkillResult<O>> {
  const skill = getSkill(skillKey);
  if (!skill) {
    throw new AiUnavailableError(`skill "${skillKey}" não registrada.`, { reason: 'blocked' });
  }

  const runner = runnerStore[RUNNER_KEY];
  if (runner) return (await runner(skill, input, ctx, opts)) as RunSkillResult<O>;

  const contexts = await readSystemConfig<Record<string, boolean>>('ai_assistant.contexts');
  if (contexts?.[skill.context] === false) {
    // Só `=== false` desliga; ausente = ligado.
    throw new AiUnavailableError(`contexto "${skill.context}" desligado.`, { reason: 'blocked' });
  }

  if (
    skill.rateLimit &&
    !checkRateLimit(`${skillKey}:${ctx.userId}`, skill.rateLimit.max, skill.rateLimit.windowMs)
  ) {
    throw new AiRateLimitedError('rate limit.', {
      retryAfterSec: Math.ceil(skill.rateLimit.windowMs / 1000),
    });
  }

  const provider = await resolveProvider({
    provider: opts?.provider,
    model: opts?.model,
    db: ctx.db,
  });
  const loaded = (await skill.loadContext?.(input, ctx)) as unknown;
  const { systemPrompt, contents } = skill.buildPrompt(input, loaded);
  const req = {
    systemPrompt,
    contents,
    schema: skill.schema,
    timeoutMs: skill.timeoutMs ?? (Number(process.env.AI_TIMEOUT_MS ?? 18000) || 18000),
    temperature: opts?.temperature ?? 0.2,
    ...(skill.thinking ? { thinking: skill.thinking } : {}),
  };
  const startedAt = Date.now();
  let raw: Record<string, unknown>;
  let usage: AiUsage | null = null;
  let model: string | null = provider.model ?? null;
  if (provider.generateStructuredWithUsage) {
    const r = await provider.generateStructuredWithUsage(req);
    raw = r.output;
    usage = r.usage ?? null;
    model = r.model ?? model;
  } else {
    raw = await provider.generateStructured(req);
  }
  return {
    output: skill.validate(raw, loaded, input) as O,
    provider: provider.id,
    model,
    usage,
    durationMs: Date.now() - startedAt,
  };
}
