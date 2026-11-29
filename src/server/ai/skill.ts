/**
 * Registry de skills de IA (server-side). Uma `AiSkill` empacota tudo que o
 * orquestrador (`runSkill`) precisa: como carregar contexto, montar o prompt,
 * o schema estruturado esperado e como validar/mapear a resposta crua.
 *
 * O `context` agrupa skills para o liga/desliga em `ai_assistant.contexts`
 * (ver `run-skill.ts`).
 */

import type { AiUserDb } from './db';

export interface AiSkillContext {
  userId: string;
  tenantId: string;
  /** JWT do usuário para ler banco/credenciais (fluxo root da revisão por IA). */
  db?: AiUserDb;
}

export interface AiSkill<I = unknown, L = unknown, O = unknown> {
  key: string;
  /** Agrupa skills para o toggle on/off (`ai_assistant.contexts[context]`). */
  context: string;
  loadContext?(input: I, ctx: AiSkillContext): Promise<L>;
  buildPrompt(input: I, loaded: L): { systemPrompt: string; contents: unknown };
  schema: unknown;
  validate(raw: Record<string, unknown>, loaded: L, input: I): O;
  rateLimit?: { max: number; windowMs: number };
  /** `'off'` = sem raciocínio do modelo (resposta rápida em tela). Ausente = padrão do provedor. */
  thinking?: 'off';
  /** Prazo da chamada desta skill (ms). Ausente = `AI_TIMEOUT_MS` (padrão 18 s). */
  timeoutMs?: number;
}

const registry = new Map<string, AiSkill>();

export function registerSkill(skill: AiSkill): void {
  registry.set(skill.key, skill);
}

export function getSkill(key: string): AiSkill | undefined {
  return registry.get(key);
}

/** Contextos distintos das skills registradas — usado pela tela de configuração. */
export function listSkillContexts(): string[] {
  return [...new Set([...registry.values()].map((s) => s.context))];
}
