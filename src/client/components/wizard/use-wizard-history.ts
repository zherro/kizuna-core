'use client';

import { useCallback, useEffect, useRef } from 'react';

export interface UseWizardHistoryOptions {
  /** Chave das entradas no `history.state` (ex.: `wz:services`). Separa wizards aninhados. */
  key: string;
  /** Passo atual (índice na lista resolvida). */
  index: number;
  /** O "voltar"/"avançar" do navegador mudou o passo: leve o wizard para `index` (sem gravar). */
  onPop: (index: number) => void;
  /**
   * URL das entradas novas. Ex.: a rota de edição depois que a linha nasce — sem isto, as entradas
   * empilhadas depois da criação mantêm a URL do cadastro novo. `null`/ausente = a URL atual.
   */
  url?: string | null;
  /** Desliga sem mudar a ordem dos hooks (padrão `true`). */
  enabled?: boolean;
}

/**
 * Cada passo do wizard é uma entrada do histórico do navegador (`history.pushState`, mesma rota):
 * o "voltar" do celular volta UM passo em vez de sair do wizard; o "Voltar" da tela usa o mesmo
 * caminho (`back`). Passo novo à frente empilha; voltar pela tela (trilho) desempilha até o passo
 * (ou até o mais próximo antes dele e empilha o alvo). O estado guarda só as nossas chaves — o
 * Next copia o estado interno dele para a entrada nova (pushState nativo é suportado).
 *
 * Genérico: não sabe nada de recurso nem de modo. Recarregar volta ao passo inicial (o wizard
 * relê o registro em edição).
 */
export function useWizardHistory({
  key,
  index,
  onPop,
  url,
  enabled = true,
}: UseWizardHistoryOptions): { back: (fallback: () => void) => void } {
  const depthKey = `${key}:d`;
  /** Índice do passo de cada entrada nossa; posição 0 = a entrada em que o wizard abriu. */
  const stack = useRef<number[]>([index]);
  const depth = useRef(0);
  const last = useRef(index);
  const mounted = useRef(false);
  /** A tela voltou para um passo sem entrada própria: depois do `history.go`, empilha este. */
  const pendingTarget = useRef<number | null>(null);
  const onPopRef = useRef(onPop);
  const urlRef = useRef(url);
  useEffect(() => {
    onPopRef.current = onPop;
    urlRef.current = url;
  });

  const write = useCallback(
    (mode: 'push' | 'replace', i: number, d: number) => {
      const data = { ...ourKeys(window.history.state), [key]: i, [depthKey]: d };
      const target = urlRef.current ?? undefined;
      if (mode === 'push') window.history.pushState(data, '', target);
      else window.history.replaceState(data, '', target);
    },
    [key, depthKey]
  );

  useEffect(() => {
    if (!enabled) return;
    const onPopState = (event: PopStateEvent) => {
      const state = (event.state ?? {}) as Record<string, unknown>;
      // Entrada sem a nossa chave = fora do wizard (a página de antes): o Next cuida da navegação.
      if (typeof state[key] !== 'number') return;
      const i = state[key] as number;
      const d = typeof state[depthKey] === 'number' ? (state[depthKey] as number) : 0;
      depth.current = d;
      stack.current = stack.current.slice(0, d + 1);
      stack.current[d] = i;
      // Entrada de antes da criação da linha (URL do cadastro novo): volta à URL de edição.
      if (urlRef.current && window.location.pathname + window.location.search !== urlRef.current) {
        write('replace', i, d);
      }
      const target = pendingTarget.current;
      pendingTarget.current = null;
      if (target !== null && target > i) {
        depth.current = d + 1;
        stack.current[d + 1] = target;
        write('push', target, d + 1);
        last.current = target;
        return;
      }
      last.current = i;
      onPopRef.current(i);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [enabled, key, depthKey, write]);

  useEffect(() => {
    if (!enabled) return;
    if (!mounted.current) {
      // Primeiro passo mostrado (pode já ser um passo adiantado, ex. retomar um rascunho): é a
      // entrada em que o wizard abriu.
      mounted.current = true;
      stack.current = [index];
      last.current = index;
      depth.current = 0;
      // Marca a entrada de abertura como nossa: voltar até ela volta a este passo (e não é
      // confundida com a página de antes do wizard).
      write('replace', index, 0);
      return;
    }
    if (index === last.current) return;
    if (index > last.current) {
      depth.current += 1;
      stack.current = [...stack.current.slice(0, depth.current), index];
      write('push', index, depth.current);
      last.current = index;
      return;
    }
    // Voltou pela tela (trilho/seletor) para um passo anterior: desempilha as entradas à frente.
    let k = 0;
    while (depth.current - k > 0 && stack.current[depth.current - k] > index) k += 1;
    last.current = index;
    if (k === 0) {
      write('replace', index, depth.current);
      stack.current[depth.current] = index;
      return;
    }
    if (stack.current[depth.current - k] !== index) pendingTarget.current = index;
    window.history.go(-k);
  }, [enabled, index, write]);

  const back = useCallback(
    (fallback: () => void) => {
      if (enabled && depth.current > 0) {
        window.history.back();
        return;
      }
      fallback();
    },
    [enabled]
  );

  return { back };
}

/** O estado do histórico sem as chaves internas do Next (`__NA`, `__PRIVATE_…`, `_N`). */
function ourKeys(state: unknown): Record<string, unknown> {
  if (!state || typeof state !== 'object') return {};
  return Object.fromEntries(
    Object.entries(state as Record<string, unknown>).filter(
      ([k]) => !k.startsWith('__') && k !== '_N'
    )
  );
}
